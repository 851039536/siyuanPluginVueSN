// 「需同步」远程检查的进度视图模型
//
// 独立成文件而不是塞进 queryScheduler.ts：调度契约（单飞/新鲜度）与「这次检查走到哪一步」
// 是两件事。组件只依赖本类型，不感知 AbortController / 并发池等编排细节。

/**
 * 检查阶段：
 *   idle         空闲（未开始 / 汇总已自动收起）
 *   preparing    已触发，等待本地状态补载开始
 *   local        正在读到本地 ahead/behind（0 网络）
 *   remote       正在逐项目 fetch 远程
 *   done         本轮完成（短暂展示汇总后回到 idle）
 *   canceled     用户/视图切换中止（短暂展示汇总后回到 idle）
 */
export type NeedsSyncPhase = "idle" | "preparing" | "local" | "remote" | "done" | "canceled"

/** 单阶段计数（本地补载 / 远程检查共用形状） */
export interface NeedsSyncPhaseCounters {
  /** 已处理项目数（含失败与跳过） */
  done: number
  /** 本轮计划处理的项目数（0 = 未开始或无需处理） */
  total: number
}

/** 远程检查计数（额外区分失败与因取消/预算跳过的项目） */
export interface NeedsSyncRemoteCounters extends NeedsSyncPhaseCounters {
  /** fetch 失败或无法判定 behind 的项目数 */
  failed: number
  /** 取消 / 轮次预算到点而未完成的项目数 */
  skipped: number
}

/** 「需同步」检查进度（组件 props 与空态文案共用同一数据源） */
export interface NeedsSyncProgressView {
  phase: NeedsSyncPhase
  local: NeedsSyncPhaseCounters
  remote: NeedsSyncRemoteCounters
  /** 本轮已用时（ms，仅检查期间每秒推进） */
  elapsedMs: number
  /** 最近一次**完整且可信**检查完成的时间戳（0 = 本次会话从未完成过一轮） */
  lastCheckedAt: number
  /** 本轮是否因达到时间上限而提前收尾（空态据此区分「未检查」与「超时」） */
  budgetExceeded: boolean
}

/**
 * 检查是否正在进行（preparing / local / remote）。
 *
 * 进度条、空态图标、编排层三处共用同一判据；不要各写一份 phase 比较，
 * 否则新增阶段时必然漏改一处。
 */
export function isNeedsSyncActivePhase(phase: NeedsSyncPhase): boolean {
  return phase === "preparing" || phase === "local" || phase === "remote"
}

/** 创建初始进度（每次 reset 复用，避免字段漂移） */
export function createNeedsSyncProgress(): NeedsSyncProgressView {
  return {
    phase: "idle",
    local: {
      done: 0,
      total: 0,
    },
    remote: {
      done: 0,
      total: 0,
      failed: 0,
      skipped: 0,
    },
    elapsedMs: 0,
    lastCheckedAt: 0,
    budgetExceeded: false,
  }
}
