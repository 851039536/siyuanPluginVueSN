// 操作流水线纯逻辑：阶段计划、阶段推进、终态收敛（无 Vue 依赖，便于单测）
import type {
  OpPipelineLane,
  PipelineOp,
  PipelineRunTimings,
  PipelineStageHistory,
  PipelineStageKey,
  PipelineStageState,
  PipelineStatus,
  RemoteProgressEvent,
} from "../types/pipeline"

/** 流水线可见阈值：短于此时间的操作不弹动画，避免瞬时操作闪烁 */
export const PIPELINE_REVEAL_DELAY_MS = 200

/** 远程阶段无新输出超过该时长 → 标记「仍在处理」（仅视觉降级） */
export const PIPELINE_STALLED_MS = 6000

/** 阶段 → i18n 文案键（文案唯一真源仍是 zh_CN.json 的 gitPush 分组） */
export const PIPELINE_STAGE_LABEL_KEY: Record<PipelineStageKey, string> = {
  prepare: "opStagePrepare",
  enumerating: "opStageEnumerating",
  counting: "opStageCounting",
  deltaCompression: "opStageDeltaCompression",
  compressing: "opStageCompressing",
  writing: "opStageWriting",
  receiving: "opStageReceiving",
  unpacking: "opStageUnpacking",
  resolving: "opStageResolving",
  remote: "opStageRemote",
  updating: "opStageUpdating",
  status: "opStageCheckStatus",
  fetch: "opStageFetch",
  inspect: "opStageInspect",
  compare: "opStageCompare",
  mergeRemote: "opStageMergeRemote",
  align: "opStageAlign",
  commitWrite: "opStageCommitWrite",
  switchExec: "opStageSwitchExec",
  refreshWorktree: "opStageRefreshWorktree",
  refreshSync: "opStageRefreshSync",
  refreshState: "opStageRefreshState",
  reloadViews: "opStageReloadViews",
  stashExec: "opStageStashExec",
  stashDrop: "opStageStashDrop",
  discardExec: "opStageDiscardExec",
  stageAll: "opStageStageAll",
  generateMsg: "opStageGenerateMsg",
  fetchExec: "opStageFetchExec",
  refreshStatus: "opStageRefreshStatus",
  statsQuery: "opStageStatsQuery",
  analysisScan: "opStageAnalysisScan",
  analysisAggregate: "opStageAnalysisAggregate",
  reportScan: "opStageReportScan",
  reportAggregate: "opStageReportAggregate",
  repoPackScan: "opStageRepoPackScan",
  repoObjectScan: "opStageRepoObjectScan",
  repoPathScan: "opStageRepoPathScan",
  repoAnchorScan: "opStageRepoAnchorScan",
  repoTimeScan: "opStageRepoTimeScan",
  tagPushExec: "opStageTagPushExec",
}

/** 推送：git 会按 枚举 → 计数 → 增量压缩 → 压缩 → 写入 → 远端 → 更新引用 输出 */
export const PUSH_STAGE_PLAN: readonly PipelineStageKey[] = [
  "prepare", "enumerating", "counting", "deltaCompression", "compressing", "writing", "remote", "updating",
]

/** 拉取 / fetch：git 按 枚举 → 计数 → 压缩 → 接收 → 解包 → 解析增量 → 更新引用 输出 */
export const PULL_STAGE_PLAN: readonly PipelineStageKey[] = [
  "prepare", "enumerating", "counting", "compressing", "receiving", "unpacking", "resolving", "updating",
]

/** 判断拉取：应用层真实步骤（mergeRemote 与 align 互斥，未执行的一方终态记为 skipped） */
export const SMART_PULL_STAGE_PLAN: readonly PipelineStageKey[] = [
  "prepare", "status", "fetch", "inspect", "compare", "mergeRemote", "align",
]

/** 手动 FETCH：应用层真实步骤（调度器不逐阶段回调，这里只展示两段） */
export const FETCH_STAGE_PLAN: readonly PipelineStageKey[] = ["fetchExec", "refreshStatus"]

/** 提交：写提交 → 刷新工作区与同步状态 */
export const COMMIT_STAGE_PLAN: readonly PipelineStageKey[] = ["commitWrite", "refreshState"]

/** Stash 保存 / 弹出 / 应用：执行 → 刷新 Stash 列表与工作区 */
export const STASH_STAGE_PLAN: readonly PipelineStageKey[] = ["stashExec", "refreshState"]

/** Stash 删除：删除 → 刷新 Stash 列表与工作区 */
export const STASH_DROP_STAGE_PLAN: readonly PipelineStageKey[] = ["stashDrop", "refreshState"]

/** 切换分支：切换 → 刷新工作区与同步状态 → 重载日志/分支 */
export const SWITCH_STAGE_PLAN: readonly PipelineStageKey[] = [
  "switchExec", "refreshState", "reloadViews",
]

/** 丢弃更改：还原文件 → 刷新工作区 */
export const DISCARD_STAGE_PLAN: readonly PipelineStageKey[] = ["discardExec", "refreshWorktree"]

/** 一键暂存并提交：暂存 → 生成信息 → 提交 → 刷新 */
export const QUICK_COMMIT_STAGE_PLAN: readonly PipelineStageKey[] = [
  "stageAll", "generateMsg", "commitWrite", "refreshState",
]

/** 统计中心手动刷新：逐项目查询状态（链接审计仍走后台，不并入本 lane） */
export const STATS_STAGE_PLAN: readonly PipelineStageKey[] = ["prepare", "statsQuery"]

/** 提交分析 / 行数统计：抓取 → 聚合落盘 */
export const ANALYSIS_STAGE_PLAN: readonly PipelineStageKey[] = [
  "prepare", "analysisScan", "analysisAggregate",
]

/** 代码报告：读索引/补抓 → 聚合缓存 */
export const REPORT_STAGE_PLAN: readonly PipelineStageKey[] = [
  "prepare", "reportScan", "reportAggregate",
]

/** 仓库体检：体积汇总 → 对象候选 → 可达路径 → 锚定来源 → 时间线（空仓库时锚定/时间线由 reducer 标 skipped） */
export const REPO_SCAN_STAGE_PLAN: readonly PipelineStageKey[] = [
  "prepare", "repoPackScan", "repoObjectScan", "repoPathScan", "repoAnchorScan", "repoTimeScan",
]

/** Tag 推送：网络写操作（无本地准备步骤，不造合成阶段；完成后由调用方刷新/提示） */
export const TAG_PUSH_STAGE_PLAN: readonly PipelineStageKey[] = ["tagPushExec"]

/**
 * 全部阶段计划登记表（关系图的唯一数据来源）。
 * 新增计划必须登记到这里，否则关系图与对应单测不会收录该操作。
 */
export const PIPELINE_STAGE_PLANS: readonly (readonly PipelineStageKey[])[] = [
  PUSH_STAGE_PLAN,
  PULL_STAGE_PLAN,
  SMART_PULL_STAGE_PLAN,
  FETCH_STAGE_PLAN,
  COMMIT_STAGE_PLAN,
  STASH_STAGE_PLAN,
  STASH_DROP_STAGE_PLAN,
  SWITCH_STAGE_PLAN,
  DISCARD_STAGE_PLAN,
  QUICK_COMMIT_STAGE_PLAN,
  STATS_STAGE_PLAN,
  ANALYSIS_STAGE_PLAN,
  REPORT_STAGE_PLAN,
  REPO_SCAN_STAGE_PLAN,
  TAG_PUSH_STAGE_PLAN,
]

/** 终态判定：终态 lane 不再接受新事件 */
export function isLaneTerminal(status: PipelineStatus): boolean {
  return status === "done" || status === "skipped" || status === "fail" || status === "canceled"
}

/**
 * 把起止时间换算成展示用整秒数。
 * @param startedAt - 操作或阶段开始时间。
 * @param endedAt - 已结束时的结束时间；运行中省略，改用当前时钟。
 * @param now - 当前时钟。
 * @returns 不小于 0 的整秒耗时。
 */
export function elapsedSeconds(startedAt: number, endedAt: number | undefined, now: number): number {
  return Math.max(0, Math.floor(((endedAt ?? now) - startedAt) / 1000))
}

/**
 * lane 联动高亮键：scope 为项目 id。全局 lane（无 scope）不参与联动，
 * 因为卡片内不会出现同一条全局 lane，点亮了也没有对应对象。
 */
export function laneHighlightKey(scope: string | undefined, laneId: string): string {
  return scope ? `${scope}::${laneId}` : ""
}

/** Dock 折叠组头的高亮键：代表「该项目任一 lane」，用于未展开时也能联动 */
export function groupHighlightKey(scope: string): string {
  return `${scope}::*`
}

/**
 * 判断某条 lane 是否应联动高亮：
 * 精确命中同一条 lane，或命中所在项目的组头通配键（折叠态悬停组头时点亮卡片内全部 lane）。
 */
export function isLaneHighlighted(
  focusedKey: string,
  scope: string | undefined,
  laneId: string,
): boolean {
  if (!scope || !focusedKey) return false
  return focusedKey === laneHighlightKey(scope, laneId) || focusedKey === groupHighlightKey(scope)
}

/** 创建一条流水线（所有阶段 pending） */
export function createLane(params: {
  id: string
  key: string
  batchId: string
  op: PipelineOp
  label: string
  plan: readonly PipelineStageKey[]
  now: number
}): OpPipelineLane {
  return {
    id: params.id,
    key: params.key,
    batchId: params.batchId,
    op: params.op,
    label: params.label,
    stages: params.plan.map((key) => ({ key, status: "pending" })),
    status: "running",
    startedAt: params.now,
    visible: false,
  }
}

/** 当前正在运行的阶段（没有则返回最后一个非 pending 阶段） */
export function runningStage(lane: OpPipelineLane): PipelineStageState | undefined {
  return lane.stages.find((s) => s.status === "running")
    ?? [...lane.stages].reverse().find((s) => s.status !== "pending")
}

/**
 * 推进到某个真实阶段。
 * - 跳过的中间阶段标 skipped（未观测 ≠ 已完成）；
 * - 同阶段百分比只增不减，避免重试 / 多 ref 块导致视觉倒退；
 * - 阶段不在计划内时只更新 detail，不改变结构。
 */
export function applyStage(
  lane: OpPipelineLane,
  stage: PipelineStageKey,
  percent: number | undefined,
  detail: string | undefined,
  now: number,
): OpPipelineLane {
  if (isLaneTerminal(lane.status)) return lane
  const idx = lane.stages.findIndex((s) => s.key === stage)
  if (idx < 0) return applyDetail(lane, detail)
  // 阶段只前进不后退：嵌套操作重复上报早期阶段、或 push --all 多 ref 块时不再回卷
  const furthest = lane.stages.reduce(
    (max, item, i) => (item.status !== "pending" ? i : max),
    -1,
  )
  if (idx < furthest) return lane

  const stages = lane.stages.map((s, i): PipelineStageState => {
    if (i < idx) {
      // 后续阶段开始 ⇒ 上一阶段已真实结束；未观测到的中间阶段仍标 skipped
      if (s.status === "pending") return { ...s, status: "skipped", endedAt: now }
      if (s.status === "running") {
        return { ...s, status: "done", endedAt: now, stalled: false }
      }
      return s
    }
    if (i === idx) {
      const nextPercent = percent === undefined
        ? s.percent
        : Math.max(s.percent ?? 0, percent)
      return {
        ...s,
        status: "running",
        percent: nextPercent,
        detail: detail ?? s.detail,
        startedAt: s.startedAt ?? now,
        stalled: false,
      }
    }
    // 未来阶段若被上次操作置为 running（不应发生），回收为 skipped
    return s.status === "running" ? { ...s, status: "skipped", endedAt: now } : s
  })
  return { ...lane, stages, visible: lane.visible }
}

/** 只更新当前阶段的 detail（错误行 / 远端消息） */
export function applyDetail(lane: OpPipelineLane, detail: string | undefined): OpPipelineLane {
  if (!detail || isLaneTerminal(lane.status)) return lane
  const stage = runningStage(lane)
  if (!stage) return lane
  const stages = lane.stages.map((s) => (s.key === stage.key ? { ...s, detail } : s))
  return { ...lane, stages }
}

/** 重试：整条命令会从头执行，阶段全部回到 pending，避免停在上一轮的「最远阶段」 */
export function markRetry(lane: OpPipelineLane): OpPipelineLane {
  if (isLaneTerminal(lane.status)) return lane
  const stages = lane.stages.map((s) => ({
    ...s,
    status: "pending" as const,
    percent: undefined,
    stalled: false,
    detail: undefined,
    startedAt: undefined,
    endedAt: undefined,
  }))
  return { ...lane, status: "running", stages }
}

/** 智能跳过：整条 lane 标 skipped（不进入运行视图） */
export function markSkip(lane: OpPipelineLane, now: number): OpPipelineLane {
  return {
    ...lane,
    status: "skipped",
    endedAt: now,
    stages: lane.stages.map((s) => ({ ...s, status: "skipped", endedAt: now })),
  }
}

/** 标记停滞：只降级视觉，不推进阶段 */
export function markStalled(lane: OpPipelineLane): OpPipelineLane {
  if (isLaneTerminal(lane.status)) return lane
  const stages = lane.stages.map((s) => (s.status === "running" ? { ...s, stalled: true } : s))
  return { ...lane, stages }
}

/**
 * 把一条只更新进度的远程事件应用到 lane。
 * 控制类事件（开始 / 重试 / 跳过）由状态层同步处理，这里只折叠可排队的阶段与 detail。
 * @param lane - 当前 lane。
 * @param event - 已到达的真实进度事件。
 * @param at - 事件到达时间，合并刷新时不能让耗时按刷新时刻漂移。
 * @returns 应用后的事件；终态或不含进度的事件原样返回。
 */
export function applyRemoteProgress(
  lane: OpPipelineLane,
  event: RemoteProgressEvent,
  at: number,
): OpPipelineLane {
  if (isLaneTerminal(lane.status)) return lane
  if (event.kind === "stage" && event.stage) {
    return applyStage(lane, event.stage, event.percent, event.detail, at)
  }
  if (event.kind === "detail") return applyDetail(lane, event.detail)
  return lane
}

/**
 * 操作结束：running 阶段收敛为终态，pending 阶段标 skipped。
 * `done` 只代表应用层步骤走完；未观测到的可选 git 阶段仍保持 skipped。
 */
export function finalizeLane(
  lane: OpPipelineLane,
  status: "done" | "fail" | "canceled",
  now: number,
): OpPipelineLane {
  const stages = lane.stages.map((s): PipelineStageState => {
    if (s.status === "running") {
      return { ...s, status, endedAt: now, stalled: false }
    }
    if (s.status === "pending") {
      return { ...s, status: "skipped", endedAt: now }
    }
    return s
  })
  return { ...lane, status, endedAt: now, stages }
}

/**
 * 提取一次成功流水线的阶段耗时快照。
 * 只接受 done 且有结束时间：失败 / 取消的耗时会把异常值混进「上次」参考，
 * 被跳过的阶段没有 startedAt，一并排除。
 */
export function laneRunTimings(lane: OpPipelineLane): PipelineRunTimings | null {
  if (lane.status !== "done" || lane.endedAt === undefined) return null
  const stages: Partial<Record<PipelineStageKey, number>> = {}
  for (const stage of lane.stages) {
    if (stage.startedAt === undefined || stage.endedAt === undefined) continue
    stages[stage.key] = Math.max(0, stage.endedAt - stage.startedAt)
  }
  return {
    at: lane.endedAt,
    totalMs: Math.max(0, lane.endedAt - lane.startedAt),
    stages,
  }
}

/** 按记录时间裁剪「签名 → { at }」映射，保留最新 limit 条，异常签名不会无限堆积 */
export function capTimedRecord<T extends { at: number }>(
  record: Record<string, T>,
  limit: number,
): Record<string, T> {
  const items = Object.entries(record)
  if (items.length <= limit) return record
  items.sort((a, b) => b[1].at - a[1].at)
  return Object.fromEntries(items.slice(0, Math.max(1, limit)))
}

/** 历史裁剪：按各自最新一次运行时间保留最新 limit 个计划签名 */
export function capStageHistory(
  history: PipelineStageHistory,
  limit: number,
): PipelineStageHistory {
  const items = Object.entries(history)
  if (items.length <= limit) return history
  items.sort((a, b) => (b[1][0]?.at ?? 0) - (a[1][0]?.at ?? 0))
  return Object.fromEntries(items.slice(0, Math.max(1, limit)))
}
