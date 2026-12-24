<!-- 单条操作日志：摘要（本地时间 / 模块 / 动作标题 / 目标 / 结果 / 后台标记）+ 可展开详情 -->
<template>
  <li
    class="ol-item"
    :class="{ 'ol-item--expanded': expanded }"
  >
    <div
      class="ol-item__head"
      @click="emit('toggle')"
    >
      <!-- 展开按钮：原生 button（共享 Button）、aria-expanded / aria-controls 表达折叠语义 -->
      <Button
        class="ol-item__toggle"
        variant="ghost"
        text
        size="xsmall"
        icon="chevronRight"
        :aria-label="toggleLabel"
        :title="toggleLabel"
        :aria-expanded="expanded ? 'true' : 'false'"
        :aria-controls="expanded ? detailId : undefined"
        @click.stop="emit('toggle')"
      />
      <div class="ol-item__body">
        <div class="ol-item__title-row">
          <span class="ol-item__title">{{ entry.title }}</span>
          <!-- 结果始终带文字标签，颜色与图标只是辅助 -->
          <Tag
            size="xsmall"
            :variant="outcomeMeta.variant"
            :icon="outcomeMeta.icon"
          >
            {{ outcomeLabel }}
          </Tag>
          <!-- 非用户触发的动作显式标记（background → 后台 / Background；system → 系统 / System） -->
          <Tag
            v-if="entry.trigger !== 'user'"
            size="xsmall"
            variant="default"
            icon="history"
          >
            {{ triggerLabel }}
          </Tag>
        </div>
        <div class="ol-item__meta">
          <time
            class="ol-item__time"
            :datetime="isoTime"
          >{{ timeText }}</time>
          <span class="ol-item__module">{{ moduleLabel }}</span>
          <span
            v-if="entry.target"
            class="ol-item__target"
            :title="entry.target"
          >{{ t.targetLabel }}: {{ entry.target }}</span>
        </div>
      </div>
    </div>

    <!-- 详情：仅在展开时渲染，字段齐全（缺失的可选项显示占位符） -->
    <div
      v-if="expanded"
      :id="detailId"
      class="ol-item__detail"
    >
      <dl class="ol-detail">
        <div class="ol-detail__row">
          <dt class="ol-detail__label">
            {{ t.detail.action }}
          </dt>
          <dd class="ol-detail__value ol-detail__mono">
            {{ entry.action }}
          </dd>
        </div>
        <div class="ol-detail__row">
          <dt class="ol-detail__label">
            {{ t.detail.scope }}
          </dt>
          <dd
            class="ol-detail__value"
            :class="{ 'ol-detail__empty': !entry.scope }"
          >
            {{ entry.scope || noneText }}
          </dd>
        </div>
        <div class="ol-detail__row">
          <dt class="ol-detail__label">
            {{ t.detail.duration }}
          </dt>
          <dd
            class="ol-detail__value ol-detail__mono"
            :class="{ 'ol-detail__empty': entry.durationMs === undefined }"
          >
            {{ durationText }}
          </dd>
        </div>
        <div class="ol-detail__row">
          <dt class="ol-detail__label">
            {{ t.detail.trigger }}
          </dt>
          <dd class="ol-detail__value">
            {{ triggerLabel }}
          </dd>
        </div>
        <div class="ol-detail__row ol-detail__row--stack">
          <dt class="ol-detail__label">
            {{ t.detail.facts }}
          </dt>
          <dd class="ol-detail__value">
            <ul
              v-if="entry.facts && entry.facts.length"
              class="ol-facts"
            >
              <li
                v-for="(fact, index) in entry.facts"
                :key="`${index}-${fact.label}`"
                class="ol-fact"
              >
                <span class="ol-fact__label">{{ fact.label }}</span>
                <span class="ol-fact__value">{{ fact.value }}</span>
              </li>
            </ul>
            <span
              v-else
              class="ol-detail__empty"
            >{{ noneText }}</span>
          </dd>
        </div>
        <div class="ol-detail__row ol-detail__row--stack">
          <dt class="ol-detail__label">
            {{ t.detail.error }}
          </dt>
          <dd
            v-if="entry.error"
            class="ol-detail__value ol-detail__error"
          >
            {{ entry.error }}
          </dd>
          <dd
            v-else
            class="ol-detail__value ol-detail__empty"
          >
            {{ noneText }}
          </dd>
        </div>
        <div class="ol-detail__row ol-detail__row--stack">
          <dt class="ol-detail__label">
            {{ t.detail.id }}
          </dt>
          <dd class="ol-detail__value ol-detail__mono ol-detail__break">
            {{ entry.id }}
          </dd>
        </div>
      </dl>
    </div>
  </li>
</template>

<script setup lang="ts">
import type { OperationLogEntry } from "@/utils/operationLog"
import type { OperationLogI18n } from "../types"
import { computed } from "vue"
import Button from "@/components/Button.vue"
import Tag from "@/components/Tag.vue"
import { OUTCOME_DISPLAY } from "../types"
import {
  formatDuration,
  formatLocalDateTime,
  toDomIdPart,
} from "../utils"

interface Props {
  entry: OperationLogEntry
  moduleLabel: string
  t: OperationLogI18n
  expanded: boolean
}

const props = defineProps<Props>()
const emit = defineEmits<{
  toggle: []
}>()

const outcomeMeta = computed(() => (
  OUTCOME_DISPLAY[props.entry.outcome] ?? OUTCOME_DISPLAY.success
))
const outcomeLabel = computed(() => props.t.outcomes?.[props.entry.outcome] || props.entry.outcome)
const triggerLabel = computed(() => props.t.triggers?.[props.entry.trigger] || props.entry.trigger)
const noneText = computed(() => props.t.detail?.none || "—")

const timeText = computed(() => formatLocalDateTime(props.entry.at))
const isoTime = computed(() => {
  const date = new Date(props.entry.at)
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString()
})
const durationText = computed(() => formatDuration(props.entry.durationMs))

const detailId = computed(() => `ol-log-detail-${toDomIdPart(props.entry.id)}`)
const toggleLabel = computed(() => {
  const action = props.expanded ? props.t.collapse : props.t.expand
  return `${action}: ${props.entry.title || props.entry.action}`
})
</script>

<style lang="scss" scoped>
@use "../styles/OperationLogItem.scss";
</style>
