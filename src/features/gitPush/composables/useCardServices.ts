// gitPush 卡片服务注入与单项目派生（ProjectCard 及其区块组件经此取父层服务，消除中间人 props/emits）
import type { ComputedRef } from "vue"
import { computed, inject } from "vue"
import type {
  CardServices,
  GitProject,
  PushOutputEntry,
  PushStatusInfo,
  WorkingTreeInfo,
  WorkingTreeSummary,
} from "../types"
import type { OpPipelineLane } from "../types/pipeline"
import { CARD_SERVICES_KEY } from "../types"

/**
 * 卡片服务注入 + 按 project.id 派生单项目值的统一入口。
 * 传入 project 访问器（保持实时指向当前项目对象），返回 services 引用与全部派生 computed。
 * CardHeader / CardRemotes / CardActionBar 及 ProjectCard 编排层共用，杜绝重复写 inject/computed。
 */
export function useCardServices(project: () => GitProject): {
  services: CardServices
  pushStatus: ComputedRef<PushStatusInfo | undefined>
  /** 工作区摘要（固定字段、无文件清单；折叠摘要/统计/变更数使用） */
  workingTree: ComputedRef<WorkingTreeSummary | undefined>
  /** 工作区完整明细（含 files；仅展开卡片/详情 UI 使用，收起后释放） */
  workingTreeDetails: ComputedRef<WorkingTreeInfo | undefined>
  /** 待提交变更数（暂存 + 未暂存 + 未跟踪；摘要行 / Tab 徽标 / 展开落点共用） */
  changesCount: ComputedRef<number>
  committing: ComputedRef<boolean>
  stashLoading: ComputedRef<boolean>
  pullOutputs: ComputedRef<PushOutputEntry[]>
  pushOutputs: ComputedRef<PushOutputEntry[]>
  /** 运行中的推送 / 拉取 / 本地流水线（已按 200ms 可见阈值过滤） */
  pushLanes: ComputedRef<OpPipelineLane[]>
  pullLanes: ComputedRef<OpPipelineLane[]>
  localLanes: ComputedRef<OpPipelineLane[]>
  commitOutput: ComputedRef<string>
  /** 提交成功输出的倒计时令牌；0/缺失 = 非成功结果，不自动关闭 */
  commitSuccessToken: ComputedRef<number>
  /** 推送/提交成功结果自动关闭秒数（0 = 不自动关闭） */
  successAutoCloseSeconds: ComputedRef<number>
  generatingMsg: ComputedRef<{ generating: boolean, deepGenerating: boolean, text: string, seq: number }>
  gitOpLoading: ComputedRef<boolean>
  tagPushLoading: ComputedRef<string>
  genStashDescLoading: ComputedRef<boolean>
  /** 外部生成的 stash 描述文案（按项目 id 分槽，与 genStashDescLoading 同域） */
  generatedStashMsg: ComputedRef<string>
  remoteStatusLoading: ComputedRef<boolean>
  /**
   * 本项目各平台的单平台刷新状态（平台 key → 计数）。
   * 供远程行只转自己那一行的图标；整卡刷新看 remoteStatusLoading。
   */
  remotePlatformLoading: ComputedRef<Record<string, number>>
  refreshingWorkingTree: ComputedRef<boolean>
} {
  const services = inject(CARD_SERVICES_KEY)!
  const { records } = services
  const id = () => project().id

  /** 按项目 id 取 Record 条目（Record 无值时返回 undefined，模板自行降级） */
  const byId = <T>(rec: Record<string, T>): T | undefined => rec[id()]

  const pushStatus = computed(() => byId(records.pushStatuses.value))
  const workingTree = computed(() => byId(records.workingTrees.value))
  const workingTreeDetails = computed(() => byId(services.scheduler.workingTreeDetails.value))
  const changesCount = computed(() => {
    const wt = workingTree.value
    return (wt?.stagedCount || 0) + (wt?.unstagedCount || 0) + (wt?.untrackedCount || 0)
  })
  const committing = computed(() => byId(records.committing.value) ?? false)
  // 引用计数型标志：>0 视为 loading
  const stashLoading = computed(() => (byId(records.stashLoading.value) ?? 0) > 0)
  const pullOutputs = computed(() => byId(records.pullOutputs.value) ?? [])
  const pushOutputs = computed(() => byId(records.pushOutputs.value) ?? [])
  const opPipelines = computed(() => byId(records.opPipelines.value) ?? [])
  // 只渲染达到可见阈值的 lane：瞬时操作在 200ms 内结束，不会闪烁
  const pushLanes = computed(() => opPipelines.value.filter((lane) => lane.op === "push" && lane.visible))
  const pullLanes = computed(() =>
    opPipelines.value.filter(
      (lane) => (lane.op === "pull" || lane.op === "smartPull") && lane.visible,
    ),
  )
  const localLanes = computed(() =>
    opPipelines.value.filter((lane) => lane.key === "local" && lane.visible),
  )
  const commitOutput = computed(() => byId(records.commitOutputs.value) ?? "")
  const commitSuccessToken = computed(() => byId(records.commitSuccessTokens.value) ?? 0)
  const successAutoCloseSeconds = computed(() => services.shared.successAutoCloseSeconds.value)
  const generatingMsg = computed(() => byId(records.generatingMsgs.value) ?? { generating: false, deepGenerating: false, text: "", seq: 0 })
  const gitOpLoading = computed(() => (byId(records.gitOpLoading.value) ?? 0) > 0)
  const tagPushLoading = computed(() => byId(records.tagPushLoading.value) ?? "")
  const genStashDescLoading = computed(() => byId(records.genStashDescLoading.value) ?? false)
  const generatedStashMsg = computed(() => byId(records.generatedStashMsg.value) ?? "")
  const remoteStatusLoading = computed(() => (byId(records.remoteStatusLoading.value) ?? 0) > 0)
  /**
   * 只取本项目的单平台刷新计数：父层 Record 以 `项目id:平台key` 为键，
   * 这里剥掉前缀，模板就能直接按 `remotePlatformLoading[r.key]` 读。
   */
  const remotePlatformLoading = computed(() => {
    const out: Record<string, number> = {}
    const prefix = `${id()}:`
    for (const [key, count] of Object.entries(records.remotePlatformLoading.value)) {
      if (key.startsWith(prefix)) out[key.slice(prefix.length)] = count
    }
    return out
  })
  const refreshingWorkingTree = computed(() => (byId(records.refreshingWorkingTree.value) ?? 0) > 0)

  return {
    services,
    pushStatus,
    workingTree,
    workingTreeDetails,
    changesCount,
    committing,
    stashLoading,
    pullOutputs,
    pushOutputs,
    pushLanes,
    pullLanes,
    localLanes,
    commitOutput,
    commitSuccessToken,
    successAutoCloseSeconds,
    generatingMsg,
    gitOpLoading,
    tagPushLoading,
    genStashDescLoading,
    generatedStashMsg,
    remoteStatusLoading,
    remotePlatformLoading,
    refreshingWorkingTree,
  }
}
