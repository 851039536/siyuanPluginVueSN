<!-- 文档列表项组件 - 标题/元信息/徽章/发布状态 -->
<template>
  <div
    class="doc-list-item"
    @click="$emit('open', doc.id)"
  >
    <div class="doc-info">
      <div class="doc-title">
        <Icon
          icon="mdi:file-document-outline"
          class="doc-icon"
        />
        <span class="title-text">{{ doc.title }}</span>
      </div>
      <div class="doc-meta">
        <span class="meta-notebook">
          <Icon
            icon="mdi:book-outline"
            class="meta-icon"
          />
          {{ doc.notebookName }}
        </span>
        <span
          v-if="doc.hpath"
          class="meta-path"
        >{{ doc.hpath }}</span>
      </div>
    </div>
    <div
      v-if="docBadges.length > 0"
      class="doc-badges"
    >
      <Tag
        v-for="badge in docBadges"
        :key="badge.key"
        size="small"
        :variant="badge.variant"
      >
        <span class="doc-badge__content">
          <Icon
            :icon="badge.icon"
            class="badge-icon"
          />
          {{ badge.label }}
        </span>
      </Tag>
    </div>
    <div class="doc-actions">
      <span ref="attrsBtnWrapperRef">
        <Button
          class="action-btn"
          variant="ghost"
          size="xsmall"
          dense
          icon="info"
          :title="i18n.viewAttrs"
          @click.stop="$emit('attrs', doc.id)"
        />
      </span>
      <Tooltip
        :target="attrsBtnTarget"
        placement="bottom"
        :max-width="220"
      >
        <div class="unpublished-tooltip-content">
          <template v-if="doc.unpublishedPlatforms">
            <div class="tooltip-header">
              {{ i18n.unpublishedPlatforms }}
            </div>
            <div
              v-for="name in doc.unpublishedPlatforms"
              :key="name"
              class="tooltip-item"
            >{{ name }}</div>
          </template>
          <div
            v-else
            class="tooltip-header tooltip-header--published"
          >
            {{ i18n.allPublished }}
          </div>
        </div>
      </Tooltip>
    </div>
    <div class="doc-size">
      <span
        v-if="doc.wordCount > 0"
        class="wordcount-value"
      >{{ formatWords }}</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { DocI18n, DocInfo } from "../../types/index"
import { Icon } from "@iconify/vue"
import { computed, ref } from "vue"
import Button from "@/components/Button.vue"
import Tag from "@/components/Tag.vue"
import Tooltip from "@/components/Tooltip.vue"
import {
  formatWordCount,
} from "../../utils/format"
import { formatI18n, resolveI18n } from "../../utils/docI18n"

interface Props {
  doc: DocInfo
  /** docAnalysis 分片 i18n（提供字数单位模板等文案） */
  i18n: DocI18n
}

const props = defineProps<Props>()

defineEmits<{
  (e: "open", docId: string): void
  (e: "attrs", docId: string): void
}>()

/** 文案解析（缺失时返回空串并告警，不向界面暴露键名） */
function t(key: string): string {
  return resolveI18n(props.i18n, key)
}

/** 文案解析 + 占位符替换（"{count}" 形式） */
function fill(key: string, values: Record<string, string | number>): string {
  return formatI18n(props.i18n, key, values)
}

// 字符量文案模板：wordCountNormal="{count} 字符"、wordCountLarge="{countTenK} 万字符"
const formatWords = computed(() => formatWordCount(props.doc.wordCount, props.i18n.wordCountNormal, props.i18n.wordCountLarge))

/** 深度徽章文案（"{count}层"） */
const depthText = computed(() => fill("depthUnit", { count: props.doc.depth ?? 0 }))

/** 引用徽章文案（"{count}引用"） */
const refText = computed(() => fill("refUnit", { count: props.doc.refCount ?? 0 }))

/** 解析思源 yyyyMMddHHmmss 格式时间字符串为 Date */
function parseSiyuanTime(ts: string): Date | null {
  if (!ts || ts.length < 8) return null
  const year = Number.parseInt(ts.substring(0, 4))
  const month = Number.parseInt(ts.substring(4, 6)) - 1
  const day = Number.parseInt(ts.substring(6, 8))
  const hour = ts.length >= 10 ? Number.parseInt(ts.substring(8, 10)) : 0
  const min = ts.length >= 12 ? Number.parseInt(ts.substring(10, 12)) : 0
  const sec = ts.length >= 14 ? Number.parseInt(ts.substring(12, 14)) : 0
  return new Date(year, month, day, hour, min, sec)
}

type BadgeVariant = "default" | "success" | "warning" | "danger" | "info"

interface DocBadge {
  key: string
  icon: string
  label: string
  variant: BadgeVariant
}

/** 更新时间派生信息（语义色 + 可读标签），一次解析时间避免重复计算 */
const timeInfo = computed<{ variant: BadgeVariant, label: string }>(() => {
  const ts = props.doc.updated
  if (!ts) return { variant: "default", label: "" }
  const date = parseSiyuanTime(ts)
  if (!date) return { variant: "default", label: ts }
  const diffMs = Date.now() - date.getTime()
  const diffSec = Math.floor(diffMs / 1000)
  const diffDays = diffMs / 86400000

  let variant: BadgeVariant = "default"
  if (diffDays <= 7) variant = "success"
  else if (diffDays <= 30) variant = "warning"
  else if (diffDays > 180) variant = "danger"

  let label: string
  if (diffSec < 60) label = t("justNow")
  else if (diffSec < 3600) label = fill("minutesAgo", { count: Math.floor(diffSec / 60) })
  else if (diffSec < 86400) label = fill("hoursAgo", { count: Math.floor(diffSec / 3600) })
  else if (diffDays < 30) label = fill("daysAgo", { count: Math.floor(diffDays) })
  else if (diffDays < 180) label = fill("monthsAgo", { count: Math.floor(diffDays / 30) })
  else {
    label = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`
  }
  return { variant, label }
})

/** 列表项徽章（顺序与旧模板一致）：保留显示条件，由模板统一渲染 */
const docBadges = computed<DocBadge[]>(() => {
  const badges: DocBadge[] = []
  if (props.doc.updated) {
    badges.push({
      key: "time",
      icon: "mdi:clock-outline",
      label: timeInfo.value.label,
      variant: timeInfo.value.variant,
    })
  }
  if (props.doc.depth !== undefined && props.doc.depth >= 3) {
    badges.push({ key: "depth", icon: "mdi:sitemap-outline", label: depthText.value, variant: "info" })
  }
  if ((props.doc.refCount ?? 0) > 0) {
    badges.push({ key: "ref", icon: "mdi:link-variant", label: refText.value, variant: "info" })
  }
  if ((props.doc.imageCount ?? 0) > 0) {
    badges.push({ key: "image", icon: "mdi:image-outline", label: String(props.doc.imageCount), variant: "warning" })
  }
  if (props.doc.bookmark) {
    badges.push({ key: "bookmark", icon: "mdi:bookmark", label: props.doc.bookmark, variant: "warning" })
  }
  return badges
})

/** 平台提示锚点：共享 Tooltip 需要真实的按钮 DOM 作为 target */
const attrsBtnWrapperRef = ref<HTMLElement | null>(null)

function attrsBtnTarget(): HTMLElement | null {
  return attrsBtnWrapperRef.value?.querySelector("button") ?? null
}
</script>

<style lang="scss" scoped>
@use "../../styles/DocListItem.scss";
</style>
