// 判断拉取：fetch 后先比两棵树的 SHA（内容完全一致即「仅历史分叉」，默认合并并保留双方提交），
// 再按 patch-id 判断本地独有提交；确认全是远端改写后的旧副本时，
// 直接 reset --hard 对齐远端；有真实独有提交则不做任何修改。
import type { PlatformKey } from "../types/meta"
import { PLATFORM_META } from "../types/meta"
import type { GitExecutor } from "./GitExecutor"
import type { ProjectStore } from "./ProjectStore"
import type { ProjectWriteLock } from "./ProjectWriteLock"
import type { AllPlatformResult, RemoteOpResult } from "./RemoteOps"
import type { RemoteOpOptions, RemoteProgressEvent, PipelineStageKey } from "../types/pipeline"
import { createDualStreamProgressSink } from "../utils/gitProgress"
import { parseWorktreeStatusV2, findBlockingUntracked } from "../utils/gitOutput"
import { buildBranchFetchArgs, isMissingRemoteRefError, isUnknownOptionError } from "../utils/fetchArgs"
import { getProjectRemoteName } from "../utils/platform"
import { resolveValidPathWithSource } from "../utils/project"
import { getErrorMessage } from "@/utils/stringUtils"

/** 判断拉取中最多列出的阻塞提交数（避免错误提示刷屏） */
const MAX_LISTED_COMMITS = 10
/** 判断拉取中最多列出的冲突未跟踪文件数 */
const MAX_LISTED_UNTRACKED = 10

export class SmartPullOps {
  /** 老 git 不认后台 fetch 的可选开关时记住，后续直接走基础参数 */
  private branchFetchOptionalUnsupported = false

  constructor(
    private executor: GitExecutor,
    private store: ProjectStore,
    private writeLock: ProjectWriteLock,
  ) {}

  /** 只取指定远程的当前分支；强制更新跟踪 ref，不碰工作区与其他引用 */
  private async fetchBranch(
    cwd: string,
    remoteName: string,
    branch: string,
    signal: AbortSignal | undefined,
    onProgress?: (event: RemoteProgressEvent) => void,
    target?: PlatformKey,
    /** 普通拉取沿用 git 原始阶段（接收/解包/解析）；判断拉取统一归到 fetch 阶段 */
    preserveGitStages = false,
  ): Promise<void> {
    const runFetch = async (optionalFlags: boolean): Promise<void> => {
      const args = buildBranchFetchArgs(remoteName, branch, { optionalFlags })
      args.splice(1, 0, "--progress")
      const fetchSink = onProgress && target
        ? createDualStreamProgressSink({
            mapEvent: (line) => ({
              target,
              kind: "stage" as const,
              stage: preserveGitStages ? line.stage : "fetch" as const,
              // 只有数据接收/解包/解析增量的百分比有意义；枚举/计数/压缩的 100% 不能当传输进度
              percent: line.stage === "receiving" || line.stage === "unpacking" || line.stage === "resolving"
                ? line.percent
                : undefined,
              detail: line.detail,
            }),
            emit: (event) => onProgress(event),
          })
        : null
      try {
        await this.executor.execGit(
          cwd,
          args,
          signal,
          undefined,
          fetchSink ? (chunk, stream) => fetchSink.push(chunk, stream) : undefined,
        )
        fetchSink?.flush()
      } catch (e) {
        fetchSink?.flush()
        throw e
      }
    }
    try {
      await runFetch(!this.branchFetchOptionalUnsupported)
    } catch (e) {
      const msg = getErrorMessage(e) || String(e)
      if (this.branchFetchOptionalUnsupported || !isUnknownOptionError(msg)) throw e
      this.branchFetchOptionalUnsupported = true
      await runFetch(false)
    }
  }

  /**
   * 多个已确认落后的远程：并行取回各自当前分支，再串行快进工作区。
   *
   * 网络 fetch 只写 refs/remotes，互不干扰，可以并行；merge 会改工作区与 index，必须在同一把
   * 项目写锁内按顺序执行。任何一步失败即停，后续远程保留 skipped，不继续修改工作区。
   */
  async pullBehindTargets(
    id: string,
    keys: PlatformKey[],
    opts?: RemoteOpOptions,
  ): Promise<AllPlatformResult> {
    const skipped: RemoteOpResult = { ok: true, stdout: "", stderr: "", skipped: true }
    const byPlatform = {} as Record<PlatformKey, RemoteOpResult>
    for (const pm of PLATFORM_META) byPlatform[pm.key] = skipped
    const finish = (executed: RemoteOpResult[]): AllPlatformResult => ({
      success: executed.length > 0 && executed.every((r) => r.ok),
      allSkipped: executed.length === 0,
      ...byPlatform,
    })

    const project = await this.store.getProjectById(id)
    if (!project) {
      for (const pm of PLATFORM_META) byPlatform[pm.key] = { ok: false, stdout: "", stderr: "项目未找到" }
      return finish([])
    }
    const resolved = resolveValidPathWithSource(project)
    const cwd = resolved.path
    const warning = resolved.source === "fallback"
      ? "⚠ 所有已知路径均不存在，已回退主路径，请检查项目路径配置"
      : ""
    const uniqueKeys = [...new Set(keys)]
    const targets = uniqueKeys.map((key) => ({ key, remoteName: getProjectRemoteName(project, key) }))

    return this.executor.withAbortController(id, "pull", (signal) =>
      this.writeLock.runExclusive(cwd, async () => {
        if (signal.aborted) {
          for (const { key } of targets) {
            byPlatform[key] = { ok: false, stdout: "", stderr: "操作已取消", canceled: true, durationMs: 0 }
          }
          return finish(targets.map(({ key }) => byPlatform[key]))
        }
        const branch = await this.executor.getCurrentBranch(cwd).catch(() => "")
        if (!branch) {
          for (const { key } of targets) {
            byPlatform[key] = { ok: false, stdout: "", stderr: "无法确定当前分支，未执行同步" }
          }
          return finish(targets.map(({ key }) => byPlatform[key]))
        }

        const started = new Map<PlatformKey, number>()
        const fetchResults = await Promise.allSettled(targets.map(async ({ key, remoteName }) => {
          if (!remoteName) throw new Error("该平台远程未配置")
          started.set(key, Date.now())
          await this.fetchBranch(cwd, remoteName, branch, signal, opts?.onProgress, key, true)
        }))

        let stopped = false
        const executed: RemoteOpResult[] = []
        for (let i = 0; i < targets.length; i++) {
          const { key, remoteName } = targets[i]
          if (stopped) {
            byPlatform[key] = { ...skipped }
            continue
          }
          const fetch = fetchResults[i]
          if (fetch.status === "rejected") {
            const canceled = signal.aborted
            const msg = canceled ? "操作已取消" : (getErrorMessage(fetch.reason) || String(fetch.reason))
            byPlatform[key] = {
              ok: false,
              stdout: "",
              stderr: canceled ? msg : (warning ? `${warning}\n${msg}` : msg),
              canceled,
              durationMs: Date.now() - (started.get(key) ?? Date.now()),
            }
            executed.push(byPlatform[key])
            stopped = true
            continue
          }
          const ref = `${remoteName}/${branch}`
          try {
            await this.executor.execGit(cwd, ["merge", "--ff-only", ref], signal)
            byPlatform[key] = {
              ok: true,
              stdout: `已与 ${ref} 同步`,
              stderr: "",
              durationMs: Date.now() - (started.get(key) ?? Date.now()),
            }
          } catch (e) {
            const canceled = signal.aborted
            const msg = canceled ? "操作已取消" : (getErrorMessage(e) || String(e))
            byPlatform[key] = {
              ok: false,
              stdout: "",
              stderr: canceled ? msg : (warning ? `${warning}\n${msg}` : msg),
              canceled,
              durationMs: Date.now() - (started.get(key) ?? Date.now()),
            }
          }
          executed.push(byPlatform[key])
          if (!byPlatform[key].ok) stopped = true
        }
        return finish(executed)
      }),
    )
  }

  /**
   * 判断拉取指定远程。
   *
   * 判据（缺一不可）：
   *   1. 工作区无已跟踪文件的未提交改动；
   *   2. 本地领先提交满足其一：
   *      a. 两侧树的 SHA 相等 —— 内容零差异、仅提交历史分叉（远端压缩/拆分提交），
   *         此时**合并**（`merge --no-ff`）并保留双方提交记录，不做任何覆盖；
   *      b. 按 patch-id 比较后均为远程已包含的旧副本（提交信息/SHA 重写不会产生独有提交）；
   *   3. 未跟踪文件不会与远端新树冲突（reset --hard 只删除「挡路」的未跟踪文件）。
   * 满足 a 时合并；满足 b 时强制对齐远端（不建备份分支，旧提交仅能通过 reflog 找回）；
   * 任一不满足则不改动仓库。
   */
  async smartPullSingle(
    id: string,
    target: PlatformKey,
    opts?: RemoteOpOptions,
  ): Promise<RemoteOpResult> {
    const project = await this.store.getProjectById(id)
    if (!project) return { ok: false, stdout: "", stderr: "项目未找到" }

    const resolved = resolveValidPathWithSource(project)
    const cwd = resolved.path
    const pathWarning = resolved.source === "fallback"
      ? "⚠ 所有已知路径均不存在，已回退主路径，请检查项目路径配置"
      : ""
    const remoteName = getProjectRemoteName(project, target)
    if (!remoteName) return { ok: false, stdout: "", stderr: "该平台远程未配置" }

    return this.executor.withAbortController(id, "pull", (signal) =>
      this.writeLock.runExclusive(cwd, async () => {
        const startedAt = Date.now()
        const fail = (msg: string, canceled = false): RemoteOpResult => ({
          ok: false,
          stdout: "",
          stderr: canceled ? "操作已取消" : (pathWarning ? `${pathWarning}\n${msg}` : msg),
          canceled,
          durationMs: Date.now() - startedAt,
        })
        const done = (stdout: string): RemoteOpResult => ({
          ok: true,
          stdout,
          stderr: "",
          durationMs: Date.now() - startedAt,
        })
        const canceled = () => fail("操作已取消", true)
        const emitStage = (stage: PipelineStageKey) =>
          opts?.onProgress?.({ target, kind: "stage", stage })
        const emitDetail = (detail: string) =>
          opts?.onProgress?.({ target, kind: "detail", detail })

        if (signal.aborted) return canceled()
        try {
          // 1. 一次调用同时拿「分支 + 工作区」：porcelain v2 的 `# branch.head` 与文件列表同源，
          //    取代原先 `getCurrentBranch` + `status --porcelain` 的两次进程（省 1 次进程/次操作）。
          //    顺带把「工作区必须干净」的判定提到 fetch **之前** —— 脏工作区连网络都不必发，
          //    也不必先动远程跟踪引用。v2 的 branch 已在解析层把 `(detached)` 归一化为空串。
          //    `-z` 让含换行/制表符的文件名不再错位（未跟踪清单会直接用于 reset --hard 的挡路判定）。
          emitStage("status")
          const statusRaw = await this.executor.execGit(
            cwd, ["status", "--porcelain=v2", "--branch", "-z"], signal,
          )
          const status = parseWorktreeStatusV2(statusRaw)
          const branch = status.branch
          if (!branch) {
            return fail("判断拉取失败：当前处于 detached HEAD，无法确定要覆盖的本地分支。")
          }

          // 2. 工作区必须干净：reset --hard 会丢弃已跟踪文件的未提交改动
          const dirtyTracked = status.files.filter((f) => f.status !== "untracked")
          if (dirtyTracked.length > 0) {
            return fail(
              `判断拉取已中止：工作区有 ${dirtyTracked.length} 个已跟踪文件存在未提交改动。\n`
              + "请先提交或 stash 后再试（判断拉取只在工作区干净时覆盖本地）。",
            )
          }

          // 3. 只更新远程跟踪引用，不动工作区（失败时工作区与分支均保持原状）
          emitStage("fetch")
          // 只取当前分支：强制更新远程跟踪 ref（远端改写历史时也必须能更新），不拉其他分支/tag/子模块。
          // fetch 本身不改工作区；失败时本地分支与工作区保持原状。
          try {
            await this.fetchBranch(cwd, remoteName, branch, signal, opts?.onProgress, target)
          } catch (e) {
            const msg = getErrorMessage(e) || String(e)
            if (isMissingRemoteRefError(msg)) {
              return fail(`判断拉取失败：远程分支 ${remoteName}/${branch} 不存在（可能已被删除，或远程配置指向了别的仓库）。`)
            }
            throw e
          }

          // 4. 先让快进本身给出结果：已最新或可快进都直接成功，不再单跑 ahead/behind 查询。
          emitStage("inspect")
          const ref = `${remoteName}/${branch}`
          emitStage("align")
          try {
            await this.executor.execGit(cwd, ["merge", "--ff-only", ref], signal)
            return done(`判断拉取完成：已与 ${ref} 同步（本地没有需要保留的独有提交）。`)
          } catch (e) {
            if (signal.aborted) throw e
            const mergeError = getErrorMessage(e) || String(e)
            // --ff-only 在分叉与 unrelated histories 上都不会动工作区。用图关系区分：
            // HEAD 是远端祖先却失败，只可能是未跟踪文件/锁等挡住了快进，必须原样报错，不能继续走 reset。
            let canFastForward = false
            try {
              await this.executor.execGit(cwd, ["merge-base", "--is-ancestor", "HEAD", ref], signal)
              canFastForward = true
            } catch (e2) {
              if (signal.aborted) throw e2
            }
            if (canFastForward) {
              return fail(`判断拉取失败：无法快进到 ${ref}：${mergeError}`)
            }
          }

          // 5. 树等价判据：多提交压成一条（或反向拆分）时 patch-id 互不相等，但两侧最终内容可能完全相同。
          //    fetch 已完成，两棵树的 SHA 在本地即可比较；相等即「仅历史分叉」，合并保留双方提交记录，
          //    不做任何覆盖（与 reset --hard 相反，零风险）。
          emitStage("compare")
          let aheadCountPromise: Promise<number> | null = null
          const countLocalAhead = (): Promise<number> => {
            if (!aheadCountPromise) {
              aheadCountPromise = this.executor.execGit(cwd, ["rev-list", "--count", `${ref}..HEAD`], signal)
                .then((raw) => Number.parseInt(raw.trim(), 10) || 0, () => 0)
            }
            return aheadCountPromise
          }
          const treeShas = await this.executor.execGit(
            cwd, ["rev-parse", "HEAD^{tree}", `${ref}^{tree}`], signal,
          )
          const [headTree, remoteTree] = treeShas.split("\n").map((line) => line.trim())
          if (headTree && remoteTree && headTree === remoteTree) {
            // 无共同祖先（仓库被重新 init、根提交被改写）不算「历史分叉」：merge 会拒绝
            // unrelated histories，这种情况交给下方 patch-id 兜底（旧副本则对齐远端）。
            const hasCommonBase = await this.executor
              .execGit(cwd, ["merge-base", "HEAD", ref], signal)
              .then((raw) => raw.trim().length > 0)
              .catch(() => false)
            if (hasCommonBase) {
              emitStage("mergeRemote")
              await this.executor.execGit(cwd, ["merge", "--no-ff", "--no-edit", ref], signal)
              const ahead = await countLocalAhead()
              return done(
                `判断拉取完成：远端内容与本地完全一致（仅提交历史分叉），已合并 ${ref} 并保留双方提交记录。\n`
                + `如需直线历史，可在该仓库执行 git reset --hard ${ref}`
                + `（会丢弃本地 ${ahead} 个提交记录，代码无变化）。`,
              )
            }
          }

          // 6. 兜底判据：patch-id 忽略提交信息与 SHA，只有真正独有的改动才计入
          emitStage("compare")
          const uniqueRaw = await this.executor.execGit(cwd, [
            "rev-list", "--cherry-pick", "--right-only", "--count", `${ref}...HEAD`,
          ], signal)
          const uniqueLocal = Number.parseInt(uniqueRaw.trim(), 10) || 0
          if (uniqueLocal > 0) {
            const listRaw = await this.executor.execGit(cwd, [
              "rev-list", "--oneline", "--cherry-pick", "--right-only", `${ref}...HEAD`,
            ], signal)
            const list = listRaw.split("\n").filter(Boolean).slice(0, MAX_LISTED_COMMITS)
            return fail([
              `判断拉取已中止：本地有 ${uniqueLocal} 个远端未包含的独有提交，为避免丢失工作未做任何修改。`,
              ...list,
              uniqueLocal > list.length ? `… 其余 ${uniqueLocal - list.length} 个提交未列出` : "",
              `如确认要放弃这些提交，请在终端手动执行 git reset --hard ${ref}（可先建备份分支）。`,
            ].filter(Boolean).join("\n"))
          }

          // 7. 未跟踪文件只在会与远端新树冲突时阻塞（reset --hard 会删除挡路项）
          const untracked = status.files.filter((f) => f.status === "untracked").map((f) => f.path)
          if (untracked.length > 0) {
            const treeRaw = await this.executor.execGit(
              cwd, ["ls-tree", "-r", "--name-only", ref], signal,
            )
            const blocked = findBlockingUntracked(untracked, treeRaw.split("\n").filter(Boolean))
            if (blocked.length > 0) {
              return fail([
                "判断拉取已中止：以下未跟踪文件会被强制对齐覆盖，已保留原状：",
                ...blocked.slice(0, MAX_LISTED_UNTRACKED).map((p) => `  ${p}`),
                blocked.length > MAX_LISTED_UNTRACKED
                  ? `… 其余 ${blocked.length - MAX_LISTED_UNTRACKED} 个文件未列出`
                  : "",
                "请先移走这些文件或将其加入 .gitignore 后重试。",
              ].filter(Boolean).join("\n"))
            }
          }

          // 8. 强制对齐（调用方已二次确认，不建备份分支）
          emitStage("align")
          const ahead = await countLocalAhead()
          await this.executor.execGit(cwd, ["reset", "--hard", ref], signal)

          return done(
            `判断拉取完成：本地 ${ahead} 个提交均为远端已包含的旧副本（历史被重写），已对齐到 ${ref}。\n`
            + "未创建备份分支；如需找回旧提交，可在该仓库执行 git reflog 查看并复位。",
          )
        } catch (e: unknown) {
          if (signal.aborted) return canceled()
          const msg = getErrorMessage(e) || String(e)
          emitDetail(msg)
          return fail(`判断拉取失败：${msg}`)
        }
      }),
    )
  }
}
