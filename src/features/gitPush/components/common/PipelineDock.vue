<!-- 根级操作聚合 Dock：全局任务完整展示；多项目并发时按项目折叠，展开看各自 lane -->
<template>
  <!-- 嵌套的 OpPipeline 已有 aria-live，这里只用 region 命名，避免重复播报 -->
  <div
    class="gp-dock"
    role="region"
    :aria-label="activityText"
  >
    <div class="gp-dock-head">
      <Icon
        icon="mdi:loading"
        height="12"
        class="gp-spin"
      />
      <span class="gp-dock-title">{{ activityText }}</span>
    </div>
    <div class="gp-dock-body">
      <OpPipeline
        v-if="lanes.length > 0"
        :lanes="lanes"
        :i18n="i18n"
        compact
      />
      <!-- 单项目：保持单行状态条，不为一次操作多出折叠交互 -->
      <OpPipeline
        v-if="!folded && flatProjectLanes.length > 0"
        :lanes="flatProjectLanes"
        :i18n="i18n"
        compact
      />
      <!-- 多项目并发：组头只报项目名与计数，默认折叠 -->
      <template v-if="folded">
        <div
          v-for="group in groups"
          :key="group.id"
          class="gp-dock-group"
        >
          <button
            type="button"
            class="gp-dock-group-head"
            :aria-expanded="expandedIds.has(group.id)"
            :title="group.label"
            @click="toggleGroup(group.id)"
          >
            <Icon
              :icon="expandedIds.has(group.id) ? 'mdi:chevron-down' : 'mdi:chevron-right'"
              height="12"
            />
            <span class="gp-dock-group-name">{{ group.label }}</span>
            <span class="gp-dock-group-count">{{ countText(group.lanes.length) }}</span>
          </button>
          <OpPipeline
            v-if="expandedIds.has(group.id)"
            :lanes="group.lanes"
            :i18n="i18n"
            compact
          />
        </div>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { OpPipelineGroup, OpPipelineLane } from "../../types/pipeline"
import { Icon } from "@iconify/vue"
import { computed, ref, watch } from "vue"
import OpPipeline from "../ListView/OpPipeline.vue"

const props = defineProps<{
  /** 全局 lane（label 已带「全局 · 」前缀） */
  lanes: OpPipelineLane[]
  /** 项目 lane 分组（label 只含平台/操作，不含项目名） */
  groups: OpPipelineGroup[]
  i18n: Record<string, any>
}>()

/** 多项目并发才折叠；单项目保留平铺，避免为一次操作多点一下 */
const folded = computed(() => props.groups.length > 1)

/** 未折叠时补回「项目名 · 」前缀，与折叠前的单行文案一致 */
const flatProjectLanes = computed<OpPipelineLane[]>(() =>
  props.groups.flatMap((group) =>
    group.lanes.map((lane) => ({ ...lane, label: `${group.label} · ${lane.label}` })),
  ),
)

/** 已展开的项目 id；默认全折叠，先让用户看到「有几个项目在跑」 */
const expandedIds = ref<Set<string>>(new Set())

function toggleGroup(id: string) {
  const next = new Set(expandedIds.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  expandedIds.value = next
}

// 项目收工后清掉展开态：否则同一 id 再次出现（项目重新开始操作）会意外自动展开
watch(
  () => props.groups.map((group) => group.id).join("|"),
  () => {
    const alive = new Set(props.groups.map((group) => group.id))
    const next = new Set([...expandedIds.value].filter((id) => alive.has(id)))
    if (next.size !== expandedIds.value.size) expandedIds.value = next
  },
)

/** 进行中计数：全局 lane + 所有项目 lane，折叠时也报真实总数 */
const totalCount = computed(() =>
  props.lanes.length + props.groups.reduce((sum, group) => sum + group.lanes.length, 0),
)

/** 计数文案；缺文案时退化为「进行中 N 项」 */
const activityText = computed(() => {
  const template = props.i18n.pipelineActivity ?? "进行中 {0} 项"
  return String(template).replace("{0}", String(totalCount.value))
})

/** 组头计数文案；缺文案时退化为「N 项」 */
function countText(count: number): string {
  return String(props.i18n.pipelineGroupCount ?? "{0} 项").replace("{0}", String(count))
}
</script>

<style lang="scss">
@use "../../styles/PipelineDock.scss";
</style>
