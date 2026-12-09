// 「需同步」阶段 → 用户文案的单一真源（纯叶子模块：不读 Ref、不依赖 Vue，Node 单测直接加载）
//
// 背景：进度条（NeedsSyncProgress.vue）与列表空态（index.vue 的 listEmptyHint）曾各写一套
// phase → 文案的 switch。两处的 done 分支是**有意分叉**的（进度条报「用时」；空态优先报
// 预算超时 / 部分失败），这没问题；真正的问题是 phase 枚举与占位参数各写一遍，
// 以后加阶段或改文案只改一处就会漂移。
//
// 因此这里只统一「同一 phase 该用哪个键、占位参数取哪个数」，而不强行统一两处可见文案：
//   - progress：进度条主文案（failedText / elapsedText 仍留在组件里，避免耦合）；
//   - empty：列表空态文案（暂停态由调用方通过 paused 传入）。

import type { NeedsSyncProgressView } from "../types/syncProgress"
import { fmtTemplate } from "./i18nFormat"

/** 文案用途：进度条主文案 / 列表空态 */
export type NeedsSyncTextMode = "progress" | "empty"

export interface NeedsSyncTextOptions {
  progress: NeedsSyncProgressView
  i18n: Record<string, any>
  mode: NeedsSyncTextMode
  /** 仅 empty 模式使用：暂停中不显示「正在检查…」 */
  paused?: boolean
}

/**
 * 取消时还剩多少项目：本地阶段就被取消时 remote 还是 0/0，
 * 必须回退看 local 的剩余数，否则会谎报「剩余 0 个」。
 */
function remainingOf(p: NeedsSyncProgressView): number {
  return p.remote.total > 0
    ? Math.max(0, p.remote.total - p.remote.done)
    : Math.max(0, p.local.total - p.local.done)
}

/**
 * 本模块用到的全部文案键。
 *
 * 导出是给单测核对「真实 `zh_CN.json` 里确实存在这些键」用的：`t()` 走动态索引，
 * i18n 死键护栏只校验 json → 源码方向，util 里写错键名（少个字母）它抓不到，
 * 线上表现就是文案空白。顺带把 `t()` 的参数类型收窄成联合类型，手写未知键会被 typecheck 拦住。
 */
export const NEEDS_SYNC_TEXT_KEYS = [
  "gitOpsPausedTip",
  "needsSyncProgressPreparing",
  "needsSyncLocalProgress",
  "needsSyncRemoteProgress",
  "needsSyncProgressCanceled",
  "needsSyncProgressBudget",
  "needsSyncProgressDone",
  "needsSyncPartialFailed",
  "needsSyncEmpty",
  "needsSyncNotFetched",
] as const

type NeedsSyncTextKey = typeof NEEDS_SYNC_TEXT_KEYS[number]

/**
 * 把检查进度格式化成用户文案。
 *
 * @returns 进度条模式恒为字符串（idle 为空串）；空态模式在无法识别的 phase 上返回 null，
 *          调用方继续走自己的既有空态分支（gitOpsPaused / selectCategoryHint 等）。
 */
export function formatNeedsSyncText(opts: NeedsSyncTextOptions): string | null {
  const { progress, i18n, mode } = opts
  const t = (key: NeedsSyncTextKey): string => (i18n[key] as string) ?? ""

  // 暂停中不会有任何检查在跑：不能继续显示「正在检查…」（仅空态需要）
  if (mode === "empty" && opts.paused) return t("gitOpsPausedTip")

  switch (progress.phase) {
    case "preparing":
      return t("needsSyncProgressPreparing")
    case "local":
      return fmtTemplate(t("needsSyncLocalProgress"), progress.local.done, progress.local.total)
    case "remote":
      return fmtTemplate(t("needsSyncRemoteProgress"), progress.remote.done, progress.remote.total)
    case "canceled":
      return fmtTemplate(t("needsSyncProgressCanceled"), remainingOf(progress))
    case "done":
      if (progress.budgetExceeded) {
        return fmtTemplate(t("needsSyncProgressBudget"), progress.remote.skipped)
      }
      // 空态优先报「部分失败」：此时列表为空可能只是因为远程没查成，不能谎报「已是最新」
      if (mode === "empty" && progress.remote.failed > 0) {
        return fmtTemplate(t("needsSyncPartialFailed"), progress.remote.failed)
      }
      if (mode === "empty") return t("needsSyncEmpty")
      return fmtTemplate(
        t("needsSyncProgressDone"),
        progress.remote.done,
        progress.remote.total,
        Math.round(progress.elapsedMs / 1000),
      )
    case "idle":
      if (mode !== "empty") return ""
      // 本轮已完成过 → 确实为空；否则尚未完成一轮可信检查
      return progress.lastCheckedAt > 0 ? t("needsSyncEmpty") : t("needsSyncNotFetched")
    default:
      // 未知阶段（类型外扩时）：进度条保持空串，空态交回调用方
      return mode === "empty" ? null : ""
  }
}
