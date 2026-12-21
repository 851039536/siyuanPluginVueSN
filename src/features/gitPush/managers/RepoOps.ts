// 仓库元操作：Tag 管理、冲突检测与处理、远程配置、Git 配置查看、仓库扫描
import type {
  ConflictDetails,
  ConflictFile,
  ConflictOpType,
  ScannedGitRepo,
  TagInfo,
} from "../types/storage"
import { getNodeFsPathOs } from "@/utils/nodeModules"
import { getErrorMessage } from "@/utils/stringUtils"
import type { GitExecutor } from "./GitExecutor"
import { createCloneAbortError, normalizeCloneUrl, redactCloneOutput, repoDirNameFromUrl } from "../utils/cloneSource"
import { parseUnmergedFiles } from "../utils/gitOutput"
import { normalizePathForDedup } from "../utils/project"
import { normalizeScanDirs } from "../utils/scanImport"

/** 冲突文本读取上限（超过则要求外部处理，避免把几十 MB 文件读进渲染层） */
const CONFLICT_FILE_SIZE_LIMIT = 2 * 1024 * 1024

export class RepoOps {
  private executor: GitExecutor

  constructor(executor: GitExecutor) {
    this.executor = executor
  }

  // ── Tag 管理 ──

  /**
   * 读取本地 Tag（按 creatordate 倒序，最多 limit 条）。
   *
   * ⚠️ 命令失败时**抛出**，不吞成 `[]`：调用方要能区分「确实没有 Tag」与「读不到仓库」。
   * 后者若伪装成空列表，卡片会显示「暂无 Tag」并把 `detailsLoaded` 置真，之后再也不会重试
   * （仓库被删/权限失效时用户只能靠别的现象猜）。
   */
  async getTags(projectPath: string, limit = 10): Promise<TagInfo[]> {
    // 用不可见分隔符 0x1F（Unit Separator）替代 |，避免 subject 含 | 时解析错乱
    // 注意：for-each-ref 的十六进制转义为 %1f；%x1f 是 git log --pretty 专属，在此会被原样输出导致切分失败
    // hash 段：annotated tag 取 %(*objectname)（解引用后的 commit），lightweight tag 回落 %(objectname)（即 commit 本身）
    //
    // 用 `for-each-ref --count` 而不是 `git tag -l` + JS `.slice()`：千级 Tag 的仓库原先每次
    // 详情加载都要把全量输出传过来再丢掉，交给 git 在输出侧截断即可（limit<=0 时不加 --count）。
    const args = ["for-each-ref"]
    if (limit > 0) args.push(`--count=${limit}`)
    args.push(
      "--sort=-creatordate",
      `--format=%(refname:short)%1f%(subject)%1f%(creatordate:iso)%1f%(*objectname)%1f%(objectname)`,
      "refs/tags",
    )
    const raw = await this.executor.execGit(projectPath, args)
    const rows = raw.trim().split("\n").filter(Boolean)
    // 兜底再截一次（--count 对 limit<=0 不生效）
    return (limit > 0 ? rows.slice(0, limit) : rows).map((line) => {
      const [name, message, date, peeledHash, objectHash] = line.split("\x1F")
      return {
        name,
        message: message || undefined,
        date: date || undefined,
        hash: peeledHash || objectHash || undefined,
      }
    })
  }

  async createTag(projectPath: string, name: string, message?: string, commitRef?: string): Promise<void> {
    // "--" 分隔符防止以 "-" 开头的 tag 名被 git 解析为命令行选项；commitRef 在 "--" 之后同样无选项注入面
    const args = message ? ["tag", "-m", message, "--", name] : ["tag", "--", name]
    if (commitRef) args.push(commitRef)
    await this.executor.execGit(projectPath, args)
  }

  async deleteTag(projectPath: string, name: string): Promise<void> {
    await this.executor.execGit(projectPath, ["tag", "-d", "--", name])
  }

  async pushTag(projectPath: string, remoteName: string, tag: string): Promise<string> {
    return await this.executor.execGit(projectPath, ["push", remoteName, "--", tag])
  }

  /** 获取远程已存在的 Tag 名列表（git ls-remote --tags，网络命令走可配置的网络超时） */
  async getRemoteTags(projectPath: string, remoteName: string): Promise<string[]> {
    // `--refs` 让 ls-remote 直接不输出 annotated tag 的 `^{}` peel 行（省一次全量过滤与传输）
    const raw = await this.executor.execGit(projectPath, ["ls-remote", "--tags", "--refs", "--", remoteName])
    const names: string[] = []
    for (const line of raw.trim().split("\n").filter(Boolean)) {
      const m = line.match(/refs\/tags\/(.+)$/)
      if (m) names.push(m[1])
    }
    return names
  }

  // ── 冲突检测与处理 ──

  /**
   * 列出未合并（冲突）文件；命令失败抛出，与「无冲突」区分开（同 getTags）。
   *
   * 用 `status --porcelain=v1 -z` 而不是 `diff --diff-filter=U`：
   *   - 能同时拿到两位状态码（UU / AA / DU / UD …），冲突处理弹窗据此提示「谁删了谁改了」；
   *   - -z 保证含空格/中文的路径原样输出，直接交给 `git checkout -- <path>` 不会因转义失败。
   */
  async getConflictFiles(projectPath: string): Promise<ConflictFile[]> {
    const raw = await this.executor.execGit(projectPath, ["status", "--porcelain=v1", "-z"])
    return parseUnmergedFiles(raw)
  }

  /** 冲突详情：进行中的操作类型（决定「终止」用哪条命令）+ 全部冲突文件 */
  async getConflictDetails(projectPath: string): Promise<ConflictDetails> {
    const [type, files] = await Promise.all([
      this.getConflictOpType(projectPath),
      this.getConflictFiles(projectPath),
    ])
    return { type, files }
  }

  /**
   * 判断当前进行中的冲突操作类型。
   *
   * 用一次 `rev-parse --git-dir` 拿到仓库目录后查状态文件，而不是逐项 `rev-parse --git-path`：
   * 后者每个标记一次进程（5 次 ~1.5s），而 --git-dir 对普通仓库与 worktree 都指向正确的
   * 状态目录（merge/rebase 的状态文件就在里面），一次调用即可。
   */
  async getConflictOpType(projectPath: string): Promise<ConflictOpType> {
    const node = getNodeFsPathOs()
    if (!node) return "none"
    try {
      const gitDirRaw = await this.executor.execGit(projectPath, ["rev-parse", "--git-dir"])
      const gitDir = node.path.resolve(projectPath, gitDirRaw.trim())
      const exists = (name: string) => node.fs.existsSync(node.path.join(gitDir, name))
      if (exists("MERGE_HEAD")) return "merge"
      if (exists("rebase-merge") || exists("rebase-apply")) return "rebase"
      if (exists("CHERRY_PICK_HEAD")) return "cherry-pick"
      if (exists("REVERT_HEAD")) return "revert"
      return "none"
    } catch {
      return "none"
    }
  }

  /**
   * 读取冲突文件原文（含冲突标记），供弹窗按块解析。
   *
   * 只接受 UTF-8 文本：二进制或非 UTF-8 文件无法按块写回，交给 UI 降级为「整文件选边」。
   * 超限同样降级（把大文件塞进渲染层只会让弹窗卡死）。
   */
  async readConflictFile(
    projectPath: string,
    file: string,
  ): Promise<{ content: string, binary: boolean, tooLarge: boolean }> {
    const node = getNodeFsPathOs()
    if (!node) throw new Error("当前环境不支持文件读写")
    const abs = this.resolveRepoFile(projectPath, file)
    const buffer = await node.fs.promises.readFile(abs)
    if (buffer.length > CONFLICT_FILE_SIZE_LIMIT) return { content: "", binary: false, tooLarge: true }
    if (buffer.includes(0)) return { content: "", binary: true, tooLarge: false }
    try {
      const content = new TextDecoder("utf-8", { fatal: true }).decode(buffer)
      return { content, binary: false, tooLarge: false }
    } catch {
      return { content: "", binary: true, tooLarge: false }
    }
  }

  /**
   * 写回按块解决后的文件内容并 `git add`（标记为已解决）。
   *
   * 路径来自 git status 的相对路径，仍需校验不越出仓库根：写文件是破坏性操作，
   * 不能让构造出的 `../` 路径把仓库外的文件改掉。
   */
  async writeConflictResolution(projectPath: string, file: string, content: string): Promise<void> {
    const node = getNodeFsPathOs()
    if (!node) throw new Error("当前环境不支持文件读写")
    const abs = this.resolveRepoFile(projectPath, file)
    await node.fs.promises.writeFile(abs, content, "utf8")
    await this.executor.execGit(projectPath, ["add", "--", file])
  }

  /**
   * 解决「删除型冲突」：把该路径按删除处理（`git rm -f`），等价于「保留删除的那一侧」。
   *
   * 为什么单独一条：modify/delete（DU/UD）与 both-deleted（DD）冲突里，缺的那一侧
   * 没有 stage 2/3 对象，`checkout --ours/--theirs` 会报 pathspec 不匹配，
   * 用户既不能「用本地」也不能「用远程」，只能靠删除表达「我接受删除」。
   */
  async removeConflictFile(projectPath: string, file: string): Promise<void> {
    await this.executor.execGit(projectPath, ["rm", "--force", "--quiet", "--", file])
  }

  /** 把 git status 的相对路径解析为绝对路径，并拒绝越出仓库根的路径 */
  private resolveRepoFile(projectPath: string, file: string): string {
    const node = getNodeFsPathOs()
    if (!node) throw new Error("当前环境不支持文件读写")
    const root = node.path.resolve(projectPath)
    const abs = node.path.resolve(root, file)
    const rel = node.path.relative(root, abs)
    if (!rel || rel.startsWith("..") || node.path.isAbsolute(rel)) {
      throw new Error(`路径不在仓库内，已拒绝：${file}`)
    }
    return abs
  }

  /**
   * 终止进行中的冲突操作（merge / rebase / cherry-pick / revert 各自对应一条 abort）。
   *
   * 为什么不复用 abortMerge：它只认 MERGE_HEAD，遇到 rebase 冲突会报「当前无进行中的合并」，
   * 而用户此时恰恰最需要「退出去」。stash 恢复产生的冲突没有进行中的操作，
   * 这里给出明确说明（stash 条目未删除，数据不丢）。
   */
  async abortConflictOperation(projectPath: string): Promise<ConflictOpType> {
    const type = await this.getConflictOpType(projectPath)
    if (type === "none") {
      throw new Error("当前没有进行中的合并/变基/拣选/回滚操作。若这是 stash 恢复产生的冲突：stash 条目并未删除，请解决冲突或参考终端操作恢复")
    }
    const args = type === "merge"
      ? ["merge", "--abort"]
      : type === "rebase"
        ? ["rebase", "--abort"]
        : type === "cherry-pick"
          ? ["cherry-pick", "--abort"]
          : ["revert", "--abort"]
    await this.executor.execGit(projectPath, args)
    return type
  }

  /**
   * 冲突全部解决后完成当前操作。
   *
   * merge → `commit --no-edit`；cherry-pick / revert / rebase → 各自的 `--continue`。
   * 统一注入 `GIT_EDITOR=true`：桌面端没有交互终端，`--continue` 若打开编辑器会永久挂起。
   */
  async continueConflictOperation(projectPath: string, message?: string): Promise<string> {
    const type = await this.getConflictOpType(projectPath)
    if (type === "none") throw new Error("当前没有进行中的合并/变基/拣选/回滚操作")
    const conflicts = await this.getConflictFiles(projectPath)
    if (conflicts.length > 0) {
      throw new Error(`还有 ${conflicts.length} 个文件未解决冲突，请先标记已解决`)
    }
    const text = message?.trim() ?? ""
    if (type === "merge") {
      if (!text) return await this.executor.execGit(projectPath, ["commit", "--no-edit"])
      const out = await this.executor.execGitStreaming(
        projectPath,
        ["commit", "-F", "-"],
        text,
        { timeoutMs: 60_000 },
      )
      return out.toString("utf8")
    }
    const args = type === "rebase"
      ? ["rebase", "--continue"]
      : type === "cherry-pick"
        ? ["cherry-pick", "--continue"]
        : ["revert", "--continue"]
    return await this.executor.execGit(
      projectPath,
      args,
      undefined,
      120_000,
      undefined,
      { env: { GIT_EDITOR: "true" } },
    )
  }

  /**
   * 中止进行中的合并：先检测 MERGE_HEAD 存在才执行（stash pop 冲突等非 merge 场景
   * `git merge --abort` 只会报模糊的 "no merge to abort"，需前置识别给出明确指引）
   */
  async abortMerge(projectPath: string): Promise<void> {
    const node = getNodeFsPathOs()
    if (node) {
      const mergeHead = (await this.executor.execGit(projectPath, ["rev-parse", "--git-path", "MERGE_HEAD"]).catch(() => "")).trim()
      const inMerge = !!mergeHead && node.fs.existsSync(node.path.resolve(projectPath, mergeHead))
      if (!inMerge) {
        throw new Error("当前无进行中的合并（不存在 MERGE_HEAD）。若这是 stash 恢复产生的冲突：stash 条目并未删除，数据不会丢失，请解决冲突或参考终端操作恢复")
      }
    }
    await this.executor.execGit(projectPath, ["merge", "--abort"])
  }

  async resolveConflictFile(projectPath: string, file: string, strategy: "theirs" | "ours"): Promise<void> {
    // "--" 分隔符防止以 "-" 开头的文件路径被 git 解析为选项
    await this.executor.execGit(projectPath, ["checkout", `--${strategy}`, "--", file])
    await this.executor.execGit(projectPath, ["add", "--", file])
  }

  // ── 远程配置（"--" 分隔防止以 "-" 开头的 remote 名被 git 解析为选项，与 Tag 管理同源防护）──

  async addRemote(projectPath: string, name: string, url: string): Promise<void> {
    await this.executor.execGit(projectPath, ["remote", "add", "--", name, url])
  }

  async removeRemote(projectPath: string, name: string): Promise<void> {
    await this.executor.execGit(projectPath, ["remote", "remove", "--", name])
  }

  async renameRemote(projectPath: string, oldName: string, newName: string): Promise<void> {
    await this.executor.execGit(projectPath, ["remote", "rename", "--", oldName, newName])
  }

  async getRemoteUrl(projectPath: string, name: string): Promise<string> {
    try {
      return (await this.executor.execGit(projectPath, ["remote", "get-url", "--", name])).trim()
    } catch {
      return ""
    }
  }

  async setRemoteUrl(projectPath: string, name: string, url: string): Promise<void> {
    await this.executor.execGit(projectPath, ["remote", "set-url", "--", name, url])
  }

  // ── 仓库克隆 ──

  /**
   * 克隆前的只读预检：父目录可用、链接合法、最终目录尚不存在。
   * 克隆添加先据此检查项目重复，避免先下载完才发现路径已经归属其他项目。
   */
  planClone(parentDir: string, url: string): { url: string, parentDir: string, targetPath: string } {
    const nodeModules = getNodeFsPathOs()
    if (!nodeModules) throw new Error("Node 环境不可用")
    const { fs, path } = nodeModules
    const normalizedUrl = normalizeCloneUrl(url)
    const parent = parentDir.trim()
    if (!parent || !path.isAbsolute(parent) || !fs.existsSync(parent)) throw new Error("路径不存在")
    // statSync 包 try-catch：existsSync 与 statSync 之间存在 TOCTOU 窗口（目录被删除时抛原始 ENOENT）
    let parentIsDir = false
    try { parentIsDir = fs.statSync(parent).isDirectory() } catch { /* 视同不存在 */ }
    if (!parentIsDir) throw new Error("路径不存在或不是目录")
    const targetPath = path.join(parent, repoDirNameFromUrl(normalizedUrl))
    if (fs.existsSync(targetPath)) throw new Error("目标目录已存在")
    return {
      url: normalizedUrl,
      parentDir: parent,
      targetPath,
    }
  }

  /**
   * 放弃一个刚由本次调用完整克隆出的目录（用于克隆完成后、落库前收到取消的窄窗口）。
   * 只允许传 cloneRepo 返回的路径；普通失败由临时目录清理处理，不调用本方法。
   */
  discardClonedRepository(path: string): void {
    const fs = getNodeFsPathOs()?.fs
    if (!fs || !path) return
    try { fs.rmSync(path, { recursive: true, force: true }) } catch { /* 清理失败不遮蔽取消结果 */ }
  }

  /**
   * 克隆仓库到指定父目录下的同名子目录，返回克隆后的完整路径（5 分钟超时）。
   *
   * 先写入同父目录内的临时目录，成功后才改名为最终目录：失败/取消只清理本次创建的
   * 临时目录，不会留下占用仓库名的半成品。日志传给调用方前会脱敏 URL 中的凭据。
   */
  async cloneRepo(
    parentDir: string,
    url: string,
    onOutput?: (chunk: string) => void,
    signal?: AbortSignal,
  ): Promise<string> {
    const nodeModules = getNodeFsPathOs()
    if (!nodeModules) throw new Error("Node 环境不可用")
    const { fs, path } = nodeModules
    const plan = this.planClone(parentDir, url)
    if (signal?.aborted) throw createCloneAbortError()

    let stagingPath = ""
    try {
      stagingPath = fs.mkdtempSync(path.join(plan.parentDir, ".gitdesk-clone-"))
      // -- 结束选项解析；临时目录在成功后改名，git clone 写出的最终路径对外保持不变。
      // --progress 强制非 TTY 下也输出进度（走 stderr，由 onOutput 流式回传）。
      await this.executor.execGit(
        plan.parentDir,
        ["clone", "--progress", "--", plan.url, stagingPath],
        signal,
        300000,
        chunk => onOutput?.(redactCloneOutput(chunk, plan.url).split(stagingPath).join(plan.targetPath)),
      )
      if (signal?.aborted) throw createCloneAbortError()
      if (fs.existsSync(plan.targetPath)) throw new Error("目标目录已存在")
      fs.renameSync(stagingPath, plan.targetPath)
      stagingPath = ""
      return plan.targetPath
    } catch (error: unknown) {
      if (stagingPath) {
        try { fs.rmSync(stagingPath, { recursive: true, force: true }) } catch { /* 不遮蔽原始克隆错误 */ }
      }
      const redacted = redactCloneOutput(getErrorMessage(error) || "克隆失败", plan.url)
      const wrapped = new Error(stagingPath ? redacted.split(stagingPath).join(plan.targetPath) : redacted)
      if (error instanceof Error && error.name === "AbortError") wrapped.name = "AbortError"
      throw wrapped
    }
  }

  // ── Git 配置查看 ──

  /** 本机 home 目录（Git 全局配置执行目录） */
  private gitHomeDir(): string {
    const modules = getNodeFsPathOs()
    return modules?.os?.homedir() || process.cwd()
  }

  /** 获取本机全局 Git 配置（git config --global --list） */
  async getGitGlobalConfig(): Promise<string> {
    return this.executor.execGit(this.gitHomeDir(), ["config", "--global", "--list"])
  }

  /** 设置全局 Git 配置项（git config --global <key> <value>） */
  async setGitGlobalConfig(key: string, value: string): Promise<void> {
    await this.executor.execGit(this.gitHomeDir(), ["config", "--global", key, value])
  }

  /** 删除全局 Git 配置项（git config --global --unset-all <key>，键不存在视为成功） */
  async unsetGitGlobalConfig(key: string): Promise<void> {
    try {
      await this.executor.execGit(this.gitHomeDir(), ["config", "--global", "--unset-all", key])
    } catch { /* 删除不存在的配置项无需报错 */ }
  }

  /** 获取全局 Git 配置文件路径（~/.gitconfig） */
  getGitConfigFilePath(): string {
    const modules = getNodeFsPathOs()
    const home = modules?.os?.homedir() || process.cwd()
    return modules?.path?.join(home, ".gitconfig") || ""
  }

  /** 获取项目级 Git 配置（git config --local --list） */
  async getProjectGitConfig(projectPath: string): Promise<string> {
    return this.executor.execGit(projectPath, ["config", "--local", "--list"])
  }

  /** 设置项目级 Git 配置项（git config --local <key> <value>） */
  async setProjectGitConfig(projectPath: string, key: string, value: string): Promise<void> {
    await this.executor.execGit(projectPath, ["config", "--local", key, value])
  }

  /** 删除项目级 Git 配置项（git config --local --unset-all <key>，键不存在视为成功） */
  async unsetProjectGitConfig(projectPath: string, key: string): Promise<void> {
    try {
      await this.executor.execGit(projectPath, ["config", "--local", "--unset-all", key])
    } catch { /* 删除不存在的配置项无需报错 */ }
  }

  /**
   * 获取项目 Git 配置文件绝对路径。
   *
   * 不能直接拼 `<projectPath>/.git/config`：worktree / submodule 的 gitdir 是
   * `<repo>/.git/worktrees/<name>` 或 `<repo>/.git/modules/<name>`，配置文件不在 `.git/` 下。
   * 改问 git 自己（`rev-parse --git-path config`，输出可能相对 cwd，也可能是绝对路径）。
   */
  async getProjectGitConfigFilePath(projectPath: string): Promise<string> {
    const modules = getNodeFsPathOs()
    const raw = await this.executor.execGit(projectPath, ["rev-parse", "--git-path", "config"]).catch(() => "")
    const gitPath = raw.trim()
    if (!gitPath) return modules?.path?.join(projectPath, ".git", "config") || ""
    // resolve 同时处理相对（".git/config"）与绝对（worktree 下多为绝对）两种输出
    return modules?.path?.resolve(projectPath, gitPath) || gitPath
  }

  // ── 仓库扫描 ──

  /**
   * 递归扫描一个或多个目录查找 Git 仓库（异步层级 BFS，不阻塞渲染进程；
   * MAX_DEPTH/MAX_RESULTS 兜底防失控）。
   *
   * 多个扫描目录合并进同一层 BFS：共享 MAX_RESULTS 总上限，并按规范化仓库路径去重
   * （父目录与其内部的仓库同时作为根时不会重复）。空白路径忽略；有路径不存在时直接报错
   * 并带上该路径，避免用户不知道是哪一行填错。
   */
  async scanForGitRepos(dirPaths: string | readonly string[]): Promise<ScannedGitRepo[]> {
    const nodeModules = getNodeFsPathOs()
    if (!nodeModules) throw new Error("Node 环境不可用")
    const { fs, path } = nodeModules

    const roots = normalizeScanDirs(typeof dirPaths === "string" ? [dirPaths] : dirPaths)
    if (roots.length === 0) return []
    for (const dirPath of roots) {
      if (!fs.existsSync(dirPath)) throw new Error(`路径不存在：${dirPath}`)
      // stat 包 try-catch：existsSync 与 stat 之间存在 TOCTOU 窗口（目录被删除时抛原始 ENOENT）
      try {
        if (!(await fs.promises.stat(dirPath)).isDirectory()) throw new Error(`路径不存在或不是目录：${dirPath}`)
      } catch (e: unknown) {
        if (e instanceof Error && e.message.includes("目录")) throw e
        throw new Error(`路径不存在或不是目录：${dirPath}`)
      }
    }

    const SKIP_DIRS = new Set([
      "node_modules", ".git", "__pycache__", ".venv", "venv",
      "dist", "build", "target", "bin", "obj",
    ])
    // 扫描边界：防止选错大目录（如磁盘根）耗尽资源
    const MAX_DEPTH = 8
    const MAX_RESULTS = 500

    const results: ScannedGitRepo[] = []
    /** 已收录的仓库路径：多个根可能互为父子，结果必须按仓库路径去重 */
    const seen = new Set<string>()
    // 层级 BFS：每层并行读各目录（fs.promises 异步，不阻塞渲染进程），层内发现 .git 的目录不再下钻
    let level: { dir: string, depth: number }[] = roots.map((dir) => ({ dir, depth: 0 }))

    while (level.length > 0 && results.length < MAX_RESULTS) {
      type LevelScan = { repos: ScannedGitRepo[], nextDirs: { dir: string, depth: number }[] }
      const scans: LevelScan[] = await Promise.all(level.map(async ({ dir, depth }) => {
        try {
          const entries = await fs.promises.readdir(dir, { withFileTypes: true })
          const nextDirs: { dir: string, depth: number }[] = []
          let hasGitDir = false
          for (const entry of entries) {
            if (entry.name === ".git" && entry.isDirectory()) {
              hasGitDir = true
            } else if (entry.isDirectory() && !entry.isSymbolicLink() && !SKIP_DIRS.has(entry.name) && depth < MAX_DEPTH) {
              nextDirs.push({ dir: path.join(dir, entry.name), depth: depth + 1 })
            }
          }
          // 找到 .git 即为仓库根，不深入其子目录（避免递归扫描仓库内部）
          return { repos: hasGitDir ? [{ name: path.basename(dir), path: dir }] : [], nextDirs: hasGitDir ? [] : nextDirs }
        } catch {
          // 单目录读取失败（权限/删除竞态）跳过，不中断整体扫描
          return { repos: [], nextDirs: [] }
        }
      }))

      for (const scan of scans) {
        for (const repo of scan.repos) {
          const key = normalizePathForDedup(repo.path)
          if (seen.has(key)) continue
          seen.add(key)
          results.push(repo)
          if (results.length >= MAX_RESULTS) break
        }
        if (results.length >= MAX_RESULTS) break
      }
      level = results.length >= MAX_RESULTS ? [] : scans.flatMap((s) => s.nextDirs)
    }

    return results
  }
}
