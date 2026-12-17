// BFG 清理向导「前置检查」阶段的状态与判定（从 CleanWizardDialog 下沉）
//
// 为什么单独成 composable：检查页要一次取齐工作区/rebase/detached/shallow/Java/jar，
// 还要处理可选的远端刷新、新鲜度闸门与 jar 下载，占向导逻辑近三分之一。下沉后：
// ① 向导只保留阶段切换与模板；② 判定口径可以用假 manager 在 Node 环境单测（无需 DOM）。
//
// 口径约束：这里的检查项与 `RepoCleanOps.cleanRepo` 执行前的守卫必须同源（都走
// `manager.preflightBfg`），否则会出现「检查页全绿、开始清理却被拒」的漂移。
import type { Ref } from "vue"
import type { GitProject, GitPushManager, RemoteRefreshDetail } from "../types"
import type { BfgFetchError, BfgPreflight, BfgRemoteCoverage } from "../types/meta"
import { computed, onBeforeUnmount, ref } from "vue"
import { getErrorMessage } from "@/utils/stringUtils"
import { fmtTemplate } from "../utils/i18nFormat"
import {
  BFG_MIN_JAVA_MAJOR,
  filterFetchErrorsByRemotes,
  remoteFreshness,
  repoRemoteRefLabel,
} from "../utils/repoClean"

/** 检查项状态：loading 也阻断开始（检查没跑完就点「开始清理」等于绕过闸门） */
export type CheckStatus = "ok" | "warn" | "fail" | "loading"

/** 一行检查结论（图标状态 + 文案 + 可选悬停补充） */
export interface CheckItem {
  key: string
  status: CheckStatus
  label: string
  /** 悬停补充（长分支名 / 逐远程错误） */
  title?: string
}

/** 远端刷新状态：idle = 尚未检查；skipped = 用户没要求联网（按本地引用判定） */
interface RemoteCheckState {
  state: "idle" | "loading" | "ok" | "skipped" | "failed"
  errors: BfgFetchError[]
}

export interface BfgCleanChecksDeps {
  manager: GitPushManager
  i18n: Record<string, any>
  /** 本机实际仓库路径（多设备项目已解析；空串 = 路径不可用） */
  repoPath: Readonly<Ref<string>>
  /** 目标项目（取 4 个平台远程名：只对本应用会强推的远程负责） */
  project: Readonly<Ref<GitProject>>
  /** 错误提示槽（与向导页脚共用，失败原因就地展示而不是 alert） */
  actionError: Ref<string>
  /**
   * 可选：通过共享调度器刷新远程引用。生产入口必须注入，
   * 否则这里的 fetch 会绕过列表/统计的单飞与 remoteRefs 版本发布。
   */
  refreshRemoteRefs?: (projectId: string, signal?: AbortSignal) => Promise<RemoteRefreshDetail | null>
}

/** 检查项状态 → 图标（loading 用云同步图标，避免转圈依赖动画） */
export function checkIcon(status: CheckStatus): string {
  if (status === "ok") return "mdi:check-circle-outline"
  if (status === "fail") return "mdi:close-circle-outline"
  if (status === "warn") return "mdi:alert-circle-outline"
  return "mdi:cloud-sync-outline"
}

export function useBfgCleanChecks(deps: BfgCleanChecksDeps) {
  const { manager, i18n, repoPath, project, actionError } = deps

  const preflight = ref<BfgPreflight | null>(null)
  const jarDownloading = ref(false)
  const jarProgress = ref(0)
  /** 检查阶段的 fetch/探测是否在跑：模板据此显示 loading，而不是先闪一排红叉 */
  const checking = ref(false)
  /**
   * 清理前的远端刷新是否可选：默认关（不联网）。
   * 开启后检查阶段先 fetch --prune 再判定；关闭时直接按本地已有的远程引用校验。
   */
  const refreshBeforeCheck = ref(false)
  const remoteCheck = ref<RemoteCheckState>({ state: "idle", errors: [] })
  /** 检查阶段读到的远端覆盖度（与结果页分开：两者取数时机不同） */
  const checkCoverage = ref<BfgRemoteCoverage | null>(null)

  /** 已配置的平台远程名（只对它们负责；仓库里可能还有 origin 等本应用不管的远程） */
  const configuredRemoteNames = computed(() => new Set(
    [project.value.githubRemote, project.value.giteeRemote, project.value.giteaRemote, project.value.cnbRemote]
      .filter((name): name is string => !!name),
  ))
  const hasConfiguredRemotes = computed(() => configuredRemoteNames.value.size > 0)

  /** 只保留「本应用会强推的远程」的刷新失败：未配置远程的失败与本流程无关 */
  const configuredFetchErrors = computed(() =>
    filterFetchErrorsByRemotes(remoteCheck.value.errors, configuredRemoteNames.value),
  )

  /** 清理前的远端新鲜度：ahead 阻断、diverged 告警（只关心会被强推的远程） */
  const freshness = computed(() => remoteFreshness(checkCoverage.value, configuredRemoteNames.value))

  /** Java 版本低于 BFG 要求（只在确认版本过低时为真；解析失败不拦） */
  const javaTooOld = computed(() => {
    const pre = preflight.value
    return !!pre?.javaOk && pre.javaMajor > 0 && pre.javaMajor < BFG_MIN_JAVA_MAJOR
  })

  /** Java 检查行文案：版本过低时当场给出可操作提示，而不是等执行时才失败 */
  function javaCheckLabel(pre: BfgPreflight | null): string {
    if (!pre?.javaOk) return String(i18n.bfgCheckJava)
    if (pre.javaMajor > 0 && pre.javaMajor < BFG_MIN_JAVA_MAJOR) {
      return fmtTemplate(String(i18n.bfgCheckJavaTooOld ?? ""), pre.javaVersion, BFG_MIN_JAVA_MAJOR)
    }
    return `${i18n.bfgCheckJava} (${pre.javaVersion})`
  }

  /**
   * 远端新鲜度检查项：ahead 是唯一会阻断「开始清理」的状态。
   * 刷新是可选前置：没刷新时只给「按本地已有引用校验」的告警，不阻断；
   * 刷新失败/覆盖度读不到同样只告警——离线时清理本身仍可执行，强推还有 --force-with-lease 兜底。
   */
  const remoteCheckItem = computed<CheckItem>(() => {
    if (!hasConfiguredRemotes.value) {
      return { key: "remote", status: "ok", label: i18n.bfgCheckRemoteNoRemote }
    }
    if (checking.value || remoteCheck.value.state === "loading") {
      return { key: "remote", status: "loading", label: i18n.bfgCheckRemoteLoading }
    }
    const { ahead, diverged } = freshness.value
    if (ahead.length > 0) {
      return {
        key: "remote",
        status: "fail",
        label: fmtTemplate(i18n.bfgCheckRemoteAhead, ahead.length),
        title: ahead.map(repoRemoteRefLabel).join("\n"),
      }
    }
    // 用户没要求刷新（默认）：结论基于本地已有的远程引用，只提示不阻断
    if (remoteCheck.value.state === "skipped") {
      return {
        key: "remote",
        status: "warn",
        label: i18n.bfgCheckRemoteSkipped,
        title: i18n.bfgRefreshBeforeCheckTip,
      }
    }
    if (configuredFetchErrors.value.length > 0) {
      return { key: "remote", status: "warn", label: i18n.bfgCheckRemoteFetchFailed }
    }
    if (!checkCoverage.value) {
      return { key: "remote", status: "warn", label: i18n.bfgCheckRemoteUnavailable }
    }
    if (diverged.length > 0) {
      return {
        key: "remote",
        status: "warn",
        label: fmtTemplate(i18n.bfgCheckRemoteDiverged, diverged.length),
        title: diverged.map(repoRemoteRefLabel).join("\n"),
      }
    }
    return { key: "remote", status: "ok", label: i18n.bfgCheckRemoteOk }
  })

  /** 检查清单条目（key 对齐 i18n 键 bfgCheckWorkspace 等） */
  const checkItems = computed<CheckItem[]>(() => {
    const pre = preflight.value
    if (!pre) return []
    return [
      { key: "workspace", status: pre.dirty ? "fail" : "ok", label: i18n.bfgCheckWorkspace },
      { key: "rebase", status: pre.rebaseStuck ? "fail" : "ok", label: i18n.bfgCheckRebase },
      { key: "detached", status: pre.detached ? "fail" : "ok", label: i18n.bfgCheckDetached },
      { key: "shallow", status: pre.shallow ? "fail" : "ok", label: i18n.bfgCheckShallow },
      remoteCheckItem.value,
      { key: "java", status: pre.javaOk && !javaTooOld.value ? "ok" : "fail", label: javaCheckLabel(pre) },
      { key: "jar", status: pre.jarOk ? "ok" : "fail", label: i18n.bfgCheckJar },
    ]
  })

  /** 检查项是否全部通过：warn 放行（远端无法确认/已分叉），fail 与 loading 阻断 */
  const allChecksOk = computed(() =>
    !checking.value
    && !!preflight.value
    && checkItems.value.every((item) => item.status === "ok" || item.status === "warn"))

  /** 检查阶段在飞请求的取消句柄与代号：重进检查/关闭弹窗时作废旧结果 */
  let checkController: AbortController | null = null
  let checkToken = 0

  /** 作废在飞检查（返回策略页 / 关闭弹窗 / 重进检查） */
  function cancel(): void {
    checkToken++
    checkController?.abort()
    checkController = null
    checking.value = false
  }

  /**
   * 执行检查：可选地先刷新远端（勾了「清理前刷新远程」或点检查页「刷新远程」时才联网），
   * 再读取远端覆盖度与本地前置检查。
   *
   * 刷新是可选项而不是前置条件：默认不联网，直接按本地已有的远程引用判定，网络差/离线时
   * 也能立刻开始清理。刷新后必须立刻按覆盖度判定：强推固定用 `--force-with-lease`，
   * 刷新会让它的期望值等于远端当前值；本地若落后，清理后的强推就会覆盖远端独有提交。
   *
   * @param options.refresh 本次强制刷新（检查页的「刷新远程」按钮），忽略策略页勾选状态
   */
  async function run(options: { refresh?: boolean } = {}): Promise<void> {
    const my = ++checkToken
    checkController?.abort()
    const controller = new AbortController()
    checkController = controller
    checking.value = true
    preflight.value = null
    checkCoverage.value = null
    actionError.value = ""
    const willRefresh = hasConfiguredRemotes.value && (!!options.refresh || refreshBeforeCheck.value)
    remoteCheck.value = {
      state: !hasConfiguredRemotes.value ? "ok" : willRefresh ? "loading" : "skipped",
      errors: [],
    }

    try {
      if (willRefresh) {
        let errors: BfgFetchError[] = []
        try {
          if (deps.refreshRemoteRefs) {
            const detail = await deps.refreshRemoteRefs(project.value.id, controller.signal)
            errors = detail?.fetchErrors ?? []
            if (detail && detail.failures > 0 && errors.length === 0) {
              errors = [{ remote: "-", error: `${detail.failures}` }]
            }
          } else {
            const res = await manager.refreshRemoteTrackingRefs(repoPath.value, controller.signal)
            errors = res.fetchErrors
          }
        } catch (e) {
          // 取消优先：关闭弹窗/重进检查时不能再把结果写回旧界面
          if (controller.signal.aborted || my !== checkToken) return
          // 致命失败（路径不可用等）按「该项目刷新失败」处理，而不是让检查页整个打不开
          errors = [{ remote: "-", error: getErrorMessage(e) || String(e) }]
        }
        if (my !== checkToken) return
        remoteCheck.value = { state: errors.length > 0 ? "failed" : "ok", errors }
      }

      // 覆盖度与本地前置检查互不依赖：并行取；覆盖度失败只少一行远端结论，不影响其它检查项
      const [coverage, pre] = await Promise.all([
        hasConfiguredRemotes.value
          ? manager.getBfgRemoteCoverage(repoPath.value).catch(() => null)
          : Promise.resolve(null),
        manager.preflightBfg(repoPath.value).catch((e: unknown) => {
          if (my === checkToken) actionError.value = getErrorMessage(e) || String(e)
          return null
        }),
      ])
      if (my !== checkToken) return
      checkCoverage.value = coverage
      if (pre) preflight.value = pre
    } finally {
      if (my === checkToken) checking.value = false
    }
  }

  /**
   * 跳过在飞的远程刷新：关掉本次刷新，并按本地已有引用重跑检查。
   * 刷新只是可选前置，网络卡住时不该逼用户等一个必然失败的 fetch 超时。
   */
  function skipRefresh(): void {
    refreshBeforeCheck.value = false
    void run()
  }

  /** 下载 bfg.jar（进度回显）；成功后立刻重读预检，jar 检查项从红转绿 */
  async function downloadJar(): Promise<void> {
    jarDownloading.value = true
    jarProgress.value = 0
    try {
      await manager.downloadBfgJar((pct) => { jarProgress.value = pct })
      preflight.value = await manager.preflightBfg(repoPath.value)
    } catch (e) {
      actionError.value = getErrorMessage(e)
    } finally {
      jarDownloading.value = false
    }
  }

  // 弹窗卸载时中止在飞检查：否则关闭后 fetch 仍在跑、Promise 无人收尾
  onBeforeUnmount(cancel)

  return {
    preflight,
    jarDownloading,
    jarProgress,
    checking,
    refreshBeforeCheck,
    remoteCheck,
    checkCoverage,
    hasConfiguredRemotes,
    configuredFetchErrors,
    freshness,
    checkItems,
    allChecksOk,
    run,
    cancel,
    skipRefresh,
    downloadJar,
  }
}
