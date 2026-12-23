<!-- 操作流水线：运行中展示真实阶段（远程 git 进度 / 本地执行步骤），完成后由父层移除 -->
<template>
  <div
    class="gp-pipeline"
    :class="{ 'gp-pipeline--compact': compact }"
    role="group"
    aria-live="polite"
    :aria-label="i18n.opPipelineLabel || '操作进度'"
  >
    <div
      v-for="row in rows"
      :key="row.key"
      class="gp-pipeline-lane"
      :class="[`gp-pipeline-lane--${row.lane.status}`, { 'is-linked': row.linked }]"
      @mouseenter="enterLane(row.lane)"
      @mouseleave="leaveLane(row.lane)"
    >
      <div class="gp-pipeline-head">
        <Icon
          :icon="row.icon"
          height="12"
          :class="{ 'gp-spin': row.lane.status === 'running' && !row.stalled }"
        />
        <span
          class="gp-pipeline-label"
          :title="row.lane.label"
        >{{ row.lane.label }}</span>
        <!-- 紧凑态不展示阶段链文字，用当前阶段补足上下文 -->
        <span
          v-if="compact"
          class="gp-pipeline-current"
        >{{ row.currentStageLabel }}</span>
        <span
          v-if="row.percent !== undefined"
          class="gp-pipeline-percent"
        >{{ row.percent }}%</span>
        <span class="gp-pipeline-lane-elapsed">{{ row.elapsed }}s</span>
      </div>
      <!-- 推送详细过程：每个已执行阶段保留最后一条真实输出，便于直接核对对象数 / 体积 / 速度 -->
      <ol
        v-if="showStageDetails"
        class="gp-pipeline-process"
      >
        <li
          v-for="stage in row.processStages"
          :key="stage.key"
          class="gp-pipeline-process-stage"
          :class="[`gp-pipeline-stage--${stage.status}`, { 'is-stalled': stage.stalled }]"
          :aria-current="stage.status === 'running' ? 'step' : undefined"
        >
          <span
            class="gp-pipeline-dot"
            aria-hidden="true"
          />
          <div class="gp-pipeline-process-body">
            <span class="gp-pipeline-process-label">
              {{ stage.label }}<template v-if="stage.stalled"> · {{ i18n.opStageStillWorking }}</template>
            </span>
            <p
              v-if="stage.detail"
              class="gp-pipeline-stage-detail"
              :title="stage.detail"
            >{{ stage.detail }}</p>
          </div>
        </li>
      </ol>
      <ol
        v-else
        class="gp-pipeline-stages"
      >
        <li
          v-for="(stage, idx) in row.lane.stages"
          :key="stage.key"
          class="gp-pipeline-stage"
          :class="[`gp-pipeline-stage--${stage.status}`, { 'is-stalled': stage.stalled }]"
          :aria-current="stage.status === 'running' ? 'step' : undefined"
        >
          <span
            class="gp-pipeline-dot"
            aria-hidden="true"
          />
          <!-- 阶段标签：停滞时补「仍在处理」，避免用户以为卡死 -->
          <span
            class="gp-pipeline-stage-label"
            :title="stage.detail"
          >{{ stageLabel(stage.key) }}<template v-if="stage.stalled"> · {{ i18n.opStageStillWorking || "仍在处理" }}</template></span>
          <span
            v-if="idx < row.lane.stages.length - 1"
            class="gp-pipeline-connector"
            :class="{ 'is-active': stage.status === 'done' && row.lane.stages[idx + 1]?.status === 'running' }"
            aria-hidden="true"
          />
        </li>
      </ol>
      <!-- 真实输出 / 进度细节：默认关闭，Dock 与需要排障的视图开启 -->
      <p
        v-if="showDetail && row.detail"
        class="gp-pipeline-detail"
        :title="row.detail"
      >{{ row.detail }}</p>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { OpPipelineLane, PipelineStageKey } from "../../types/pipeline"
import { Icon } from "@iconify/vue"
import { computed } from "vue"
import { usePipelineNow } from "../../composables/usePipelineClock"
import { usePipelineHighlight } from "../../composables/usePipelineHighlight"
import {
  elapsedSeconds,
  isLaneHighlighted,
  laneHighlightKey,
  PIPELINE_STAGE_LABEL_KEY,
  runningStage,
} from "../../utils/opPipeline"

const props = withDefaults(defineProps<{
  /** 运行中的流水线（父层已按 200ms 可见阈值过滤） */
  lanes: OpPipelineLane[]
  i18n: Record<string, any>
  /** 单行紧凑形态（Dock / 多项目并发时使用） */
  compact?: boolean
  /** 展示当前阶段最后一条真实输出（排障与仓库扫描时开启） */
  showDetail?: boolean
  /** 逐阶段展开真实输出（推送过程用；普通阶段链保持紧凑） */
  showStageDetails?: boolean
  /** 联动高亮作用域（项目 id）；不传则本实例不参与卡片 ↔ Dock 联动 */
  scope?: string
}>(), {
  compact: false,
  showDetail: false,
  showStageDetails: false,
  scope: undefined,
})

/** 联动高亮状态：根组件提供；单独渲染时为空实现，不报错也不点亮 */
const { focused, focus, blur } = usePipelineHighlight()

function enterLane(lane: OpPipelineLane) {
  if (props.scope) focus(laneHighlightKey(props.scope, lane.id))
}

function leaveLane(lane: OpPipelineLane) {
  if (props.scope) blur(laneHighlightKey(props.scope, lane.id))
}

/** 只有本实例正在展示运行中 lane 时才订阅共享时钟 */
const now = usePipelineNow(() => props.lanes.some((lane) => lane.status === "running"))

/**
 * 每条 lane 的展示视图：当前阶段只解析一次，秒级时钟更新时也复用同一派生。
 * 阶段文案依赖 i18n，联动状态依赖悬停键，故一起放进 computed。
 */
const rows = computed(() => props.lanes.map((lane) => {
  const current = runningStage(lane)
  return {
    key: laneHighlightKey(props.scope, lane.id) || lane.id,
    lane,
    icon: laneIcon(lane),
    linked: isLaneHighlighted(focused.value, props.scope, lane.id),
    stalled: Boolean(current?.stalled),
    percent: current?.percent,
    elapsed: elapsedSeconds(lane.startedAt, lane.endedAt, now.value),
    currentStageLabel: current ? stageLabel(current.key) : "",
    detail: current?.detail ?? "",
    // skipped 是 git 没有输出的阶段，不是实际执行过的步骤；不列出来，避免把“未观测”当过程展示
    processStages: lane.stages
      .filter((stage) => stage.status !== "skipped")
      .map((stage) => ({ ...stage, label: stageLabel(stage.key) })),
  }
}))

/** 阶段文案走 i18n，缺失时退回阶段键（便于定位漏配文案） */
function stageLabel(key: PipelineStageKey): string {
  return props.i18n[PIPELINE_STAGE_LABEL_KEY[key]] ?? key
}

/** lane 状态图标：复用已注册的 mdi 图标，避免新增子集 */
function laneIcon(lane: OpPipelineLane): string {
  switch (lane.status) {
    case "done": return "mdi:check-circle"
    case "fail": return "mdi:alert-circle"
    case "canceled":
    case "skipped": return "mdi:minus-circle-outline"
    default: return "mdi:loading"
  }
}
</script>

<style lang="scss">
@use "../../styles/OpPipeline.scss";
</style>
