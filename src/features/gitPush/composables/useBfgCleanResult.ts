// BFG 清理向导「结果」阶段的状态与动作（从 CleanWizardDialog 下沉）
//
// 结果页要回答两件独立的事：本地重写做完了（体积/备份/HEAD 残留），以及远端是否真的同步
// （强推逐平台结果、收尾 fetch、其余分支残留）。这套状态与动作原先和计划/检查/执行混在
// 一个 1400 行组件里，下沉后可用假 manager 单测「只按已配置远程判定」「lease 拒绝文案」等口径。
//
// 依赖注入：确认弹窗由调用方（向导）持有，避免结果页自己再造一套 confirm 状态。
import type { Ref } from "vue"
import type { AllPlatformResult } from "../managers/RemoteOps"
import type { GitProject, GitPushManager } from "../types"
import type {
  BfgCleanPlan,
  BfgCleanResult,
  BfgFetchError,
  BfgHeadResidue,
  BfgRemoteCoverage,
} from "../types/meta"
import { computed, ref } from "vue"
import { getErrorMessage } from "@/utils/stringUtils"
import { getNodeFsPathOs } from "@/utils/nodeModules"
import { openLocalPath, revealLocalPath } from "../utils"
import { fmtTemplate } from "../utils/i18nFormat"
import { filterFetchErrorsByRemotes } from "../utils/repoClean"
import { PLATFORM_META } from "../types/meta"

/** 逐平台强推结果行（当前分支强推与其余分支强推共用同一形状） */
export interface BfgPushRow {
  key: string
  label: string
  ok: boolean
  skipped: boolean
  canceled: boolean
  /** --force-with-lease 拒绝：远端在清理期间又出现了本地未包含的提交 */
  leaseRejected: boolean
  reason: string
}

export interface BfgCleanResultDeps {
  manager: GitPushManager
  i18n: Record<string, any>
  /** 目标项目（取平台远程与项目 id 供强推） */
  project: Readonly<Ref<GitProject>>
  /** 本机实际仓库路径（收尾/复查/体积复测都按它执行） */
  repoPath: Readonly<Ref<string>>
  /** 清理结果（由向导执行阶段写入；本 composable 只读并回填 sizeAfter） */
  resultData: Ref<BfgCleanResult | null>
  /** 提示槽（成功收尾文案也落这里，向导页脚统一展示） */
  actionError: Ref<string>
  /** 实时日志（收尾输出追加到同一面板） */
  log: { append: (chunk: string) => void }
  /** 通用确认弹窗入口（强推其余分支前二次确认） */
  showConfirm: (title: string, message: string, onConfirm: () => void, confirmText?: string) => void
}

/**
 * `--force-with-lease` 拒绝的特征：远端在清理期间又出现了新提交（远端跟踪引用与远端实际值不符）。
 * 刻意不收 `[rejected]` / `non-fast-forward`：分支保护等拒绝也带这些字样，误判会把真正原因
 * 掩盖成「远端有新提交」。
 */
const LEASE_REJECT_RE = /stale info|fetch first|cannot lock ref/i

/**
 * 从 stderr 里挑第一条可读原因。
 * git push 的首行常是 `To <url>`，直接取首行会把「为什么失败」显示成远端地址。
 */
function firstErrorLine(stderr: string): string {
  const lines = stderr.split("\n").map((line) => line.trim()).filter(Boolean)
  const hit = lines.find((line) => /error|fatal|rejected|denied|failed/i.test(line))
  return (hit ?? lines[0] ?? "").slice(0, 120)
}

/** 把 AllPlatformResult 投影成逐平台行（当前分支与其余分支强推共用） */
function toPushRows(res: AllPlatformResult): BfgPushRow[] {
  return PLATFORM_META
    .map((pm) => ({ pm, result: res[pm.key] }))
    .filter((row) => !!row.result)
    .map(({ pm, result }) => ({
      key: pm.key,
      label: pm.label,
      ok: result.ok,
      skipped: !!result.skipped,
      canceled: !!result.canceled,
      leaseRejected: !result.ok && LEASE_REJECT_RE.test(result.stderr || ""),
      reason: firstErrorLine(result.stderr || ""),
    }))
}

export function useBfgCleanResult(deps: BfgCleanResultDeps) {
  const { manager, i18n, project, repoPath, resultData, actionError, log, showConfirm } = deps

  const forcePushing = ref(false)
  /** 收尾状态（强推后自动 fetch --prune + gc） */
  const finalizing = ref(false)
  /** 收尾阶段 fetch 失败（进入结果页，而不是只闪一下页脚文案） */
  const fetchErrors = ref<BfgFetchError[]>([])
  /** 远端覆盖情况（clean 完成时先取一次，强推/收尾后重新取） */
  const remoteCoverage = ref<BfgRemoteCoverage | null>(null)
  /** 目标文件是否仍在 HEAD（BFG 默认保护最新提交） */
  const headResidue = ref<BfgHeadResidue | null>(null)
  /** 逐平台强推结果（替换原先「结果见上方提示」的空白指向） */
  const pushResults = ref<BfgPushRow[]>([])
  /**
   * 当前分支是否已在全部已配置远程强推成功。
   * 注意它只代表「当前分支」，不代表远端所有分支都干净——后者由 remoteCoverage 判定。
   */
  const pushAttemptedOk = ref(false)

  /** 已配置的平台远程名（只对它们负责；仓库里可能还有 origin 等本应用不管的远程） */
  const configuredRemoteNames = computed(() => new Set(
    [project.value.githubRemote, project.value.giteeRemote, project.value.giteaRemote, project.value.cnbRemote]
      .filter((name): name is string => !!name),
  ))
  /** 项目是否配置了任何远程（纯本地仓库不该出现「未推送」的警告与二次确认） */
  const hasAnyRemote = computed(() => configuredRemoteNames.value.size > 0)

  /** 仍与本地不一致的远端分支（diverged / remote-only；只看已配置远程） */
  const staleRefs = computed(() =>
    (remoteCoverage.value?.stale ?? []).filter((ref) => configuredRemoteNames.value.has(ref.remote)),
  )
  /** 仅远端存在的分支：BFG 无法重写，只能删除或 fetch 成本地分支后重清 */
  const remoteOnlyRefs = computed(() => staleRefs.value.filter((ref) => ref.state === "remote-only"))
  /** 本地有同名分支、但远端仍是旧历史的分支名（去重；排除当前分支——它由「强推远端」负责） */
  const staleLocalBranches = computed(() => {
    const names = new Set<string>()
    const current = remoteCoverage.value?.currentBranch ?? ""
    for (const ref of staleRefs.value) {
      if (ref.state === "diverged" && ref.branch !== current) names.add(ref.branch)
    }
    return [...names]
  })

  /**
   * 收尾 fetch 里属于「本应用负责的远程」的失败。
   *
   * 未配置的远程（手配 origin 等）失败只作为提示列出，不参与同步判定：
   * 否则本应用负责的远程全干净也会被判成「远端未同步」，并多弹一次关闭确认。
   */
  const configuredFinalizeErrors = computed(() =>
    filterFetchErrorsByRemotes(fetchErrors.value, configuredRemoteNames.value),
  )

  /**
   * 远端是否真的干净：没有任何 stale 引用 + 已配置远程的收尾 fetch 全部成功。
   * 以 refs 实测为准，而不是「本轮点没点过强推」——没有历史变化时远端本来就已经同步。
   */
  const remoteFullySynced = computed(() =>
    hasAnyRemote.value
    && !!remoteCoverage.value
    && staleRefs.value.length === 0
    && configuredFinalizeErrors.value.length === 0,
  )

  /** 远端状态文案（未配置 / 收尾失败 / 已同步 / 当前分支已推但有残留 / 未推送） */
  const remoteStateText = computed(() => {
    if (!hasAnyRemote.value) return i18n.bfgRemoteStateNoRemote
    if (remoteFullySynced.value) return i18n.bfgRemoteSynced
    // 没有残留分支、但收尾 fetch 失败：无法确认远端状态，不能说「同步」也不能说「未推送」
    if (staleRefs.value.length === 0) return i18n.bfgRemoteFetchFailed
    if (pushAttemptedOk.value) return fmtTemplate(i18n.bfgRemotePartial, staleRefs.value.length)
    return i18n.bfgRemoteStatePending
  })

  /** 仅远端分支的处理命令（复制到终端；最多列 3 条，避免长列表挤爆弹窗） */
  const remoteOnlyCommands = computed(() =>
    remoteOnlyRefs.value
      .slice(0, 3)
      .map((ref) => `git push ${ref.remote} --delete ${ref.branch}`)
      .join("；"),
  )

  /**
   * 结果页附加事实：远端覆盖 + HEAD 保护复查。
   * 失败只降级（对应提示不显示），不影响清理结果本身。
   */
  async function refreshPostCleanFacts(plan: BfgCleanPlan): Promise<void> {
    try {
      const [coverage, residue] = await Promise.all([
        manager.getBfgRemoteCoverage(repoPath.value),
        manager.getBfgHeadResidue(repoPath.value, plan),
      ])
      remoteCoverage.value = coverage
      headResidue.value = residue
    } catch {
      /* 附加事实取不到就少两行提示，不打断结果页 */
    }
  }

  /** 只重取远端覆盖（强推/收尾后调用）；失败保留上一次结果，绝不把「查不到」当成「已同步」 */
  async function refreshCoverage(): Promise<void> {
    const coverage = await manager.getBfgRemoteCoverage(repoPath.value).catch(() => null)
    if (coverage) remoteCoverage.value = coverage
  }

  /** 应用一次强推结果：逐平台行 + 当前分支是否已成功 + 提示文案 */
  function applyPushResult(res: AllPlatformResult, updateCurrentBranch = true): { message: string, leaseRejected: boolean } {
    const rows = toPushRows(res)
    pushResults.value = rows
    const attempted = rows.filter((row) => !row.skipped)
    // 只代表「当前分支在全部已配置远程推送成功」；远端其它分支是否干净由 remoteCoverage 判定。
    // 强推其余分支的批次不改写它：那些结果与「当前分支推没推」无关。
    if (updateCurrentBranch) {
      pushAttemptedOk.value = attempted.length > 0 && attempted.every((row) => row.ok)
    }
    const failed = rows.filter((row) => !row.ok && !row.skipped)
    return {
      message: failed.length > 0
        ? `${i18n.bfgForcePushDone}（${failed.length} ${i18n.bfgForcePushFailedCount}）`
        : i18n.bfgForcePushDone,
      leaseRejected: rows.some((row) => row.leaseRejected),
    }
  }

  /** 强推当前分支（复用现有 forcePushToAll；成功后自动收尾 fetch --prune + gc 清除本地残留） */
  async function forcePush(): Promise<void> {
    if (forcePushing.value || finalizing.value) return
    forcePushing.value = true
    actionError.value = ""
    try {
      const res = await manager.forcePushToAll(project.value.id)
      const { message, leaseRejected } = applyPushResult(res)
      // lease 拒绝是「远端未被覆盖」的正面结果，必须讲清楚，否则用户以为清理失败
      await runFinalize(leaseRejected ? `${message}；${i18n.bfgForcePushLeaseRejected}` : message)
    } catch (e) {
      actionError.value = getErrorMessage(e)
    } finally {
      forcePushing.value = false
    }
  }

  /** 强推其余被 BFG 重写的本地分支（二次确认，避免误覆盖远端其它分支） */
  function forcePushBranches(): void {
    const branches = staleLocalBranches.value
    if (branches.length === 0 || forcePushing.value || finalizing.value) return
    showConfirm(
      i18n.bfgPushBranchesTitle,
      fmtTemplate(
        i18n.bfgPushBranchesConfirm,
        branches.length,
        branches.slice(0, 8).join("、"),
      ),
      () => { void doForcePushBranches() },
      i18n.bfgPushBranches,
    )
  }

  async function doForcePushBranches(): Promise<void> {
    forcePushing.value = true
    actionError.value = ""
    try {
      const res = await manager.forcePushBranchesToAll(project.value.id, staleLocalBranches.value)
      const { message, leaseRejected } = applyPushResult(res, false)
      await runFinalize(`${leaseRejected ? `${i18n.bfgForcePushLeaseRejected}；` : ""}${message}；${i18n.bfgPushBranchesDone}`)
    } catch (e) {
      actionError.value = getErrorMessage(e)
    } finally {
      forcePushing.value = false
    }
  }

  /** 收尾：fetch --prune 全部远程 + reflog 过期 + gc（同步远程跟踪引用并物理清除本地残留） */
  async function runFinalize(prefixMsg?: string): Promise<void> {
    finalizing.value = true
    try {
      log.append(`\n${i18n.bfgFinalizing}\n`)
      const result = await manager.finalizeBfgClean(repoPath.value, (chunk) => log.append(chunk))
      fetchErrors.value = result.fetchErrors
      // 收尾后再取覆盖度与体积：此前 refs/remotes 仍指旧历史，结论会失真
      await refreshCoverage()
      const freshSize = await manager.measureRepoSize(repoPath.value).catch(() => null)
      if (freshSize !== null && resultData.value) {
        resultData.value = { ...resultData.value, sizeAfter: freshSize }
      }
      const suffix = result.fetchErrors.length > 0
        ? fmtTemplate(i18n.bfgFinalizeFetchFailed, result.fetchErrors.map((e) => e.remote).join(", "))
        : i18n.bfgFinalizeDone
      actionError.value = prefixMsg ? `${prefixMsg}；${suffix}` : suffix
    } catch (e) {
      actionError.value = getErrorMessage(e)
    } finally {
      finalizing.value = false
    }
  }

  /** 打开备份所在文件夹（bundle 在应用数据目录，不在 .git 内；优先选中文件，无 shell 能力时退化为打开目录） */
  function openBackupLocation(): void {
    const backupPath = resultData.value?.backupPath
    if (!backupPath) return
    if (revealLocalPath(backupPath)) return
    const dir = getNodeFsPathOs()?.path.dirname(backupPath) ?? ""
    if (dir) void openLocalPath(dir)
  }

  /** 逐平台状态文案 */
  function pushStatusText(row: BfgPushRow): string {
    if (row.skipped) return i18n.bfgPushPlatformSkipped
    if (row.ok) return i18n.bfgPushPlatformOk
    if (row.canceled) return fmtTemplate(i18n.bfgPushPlatformFailed, i18n.canceled)
    return fmtTemplate(i18n.bfgPushPlatformFailed, row.reason || "—")
  }

  return {
    forcePushing,
    finalizing,
    fetchErrors,
    remoteCoverage,
    headResidue,
    pushResults,
    pushAttemptedOk,
    configuredRemoteNames,
    hasAnyRemote,
    staleRefs,
    remoteOnlyRefs,
    staleLocalBranches,
    configuredFinalizeErrors,
    remoteFullySynced,
    remoteStateText,
    remoteOnlyCommands,
    refreshPostCleanFacts,
    forcePush,
    forcePushBranches,
    runFinalize,
    openBackupLocation,
    pushStatusText,
  }
}
