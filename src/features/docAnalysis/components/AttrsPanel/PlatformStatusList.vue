<!-- 属性对话框 - 平台发布状态列表（点击行标记/取消发布） -->
<template>
  <div class="platform-status-list">
    <div
      v-for="platform in platforms"
      :key="platform.id"
      class="platform-status-item clickable"
      :class="{
        published: platform.published,
        marking: markingPlatform === platform.id,
      }"
      role="button"
      tabindex="0"
      :title="platform.published ? unmarkTitle(platform.name) : markTitle(platform.name)"
      @click="emit('toggle', platform)"
      @keydown.enter="emit('toggle', platform)"
    >
      <div class="platform-info">
        <Icon
          v-if="markingPlatform === platform.id"
          icon="mdi:loading"
          :size="12"
          class="status-icon spin-icon"
        />
        <Icon
          v-else
          :icon="platform.published ? 'mdi:check-circle' : 'mdi:minus-circle-outline'"
          :size="12"
          class="status-icon"
        />
        <span class="platform-name">{{ platform.name }}</span>
      </div>

      <!-- 状态徽章："已发布/未发布" -->
      <Tag
        size="xsmall"
        :variant="platform.published ? 'success' : 'secondary'"
      >
        {{ platform.published ? i18n.published : i18n.unpublished }}
      </Tag>

      <!-- 行内操作：排版发布 / 前往发布 -->
      <div
        v-if="!platform.published && platform.url"
        class="platform-actions"
      >
        <Button
          variant="success"
          size="xsmall"
          dense
          icon="themeColor"
          :title="i18n.publishFromAttrs"
          @click.stop="emit('format')"
        />
        <Button
          variant="primary"
          size="xsmall"
          dense
          icon="openInNew"
          :loading="publishGoLoading === platform.id"
          :title="i18n.copyAndGoTitle"
          @click.stop="emit('go', platform)"
        />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { DocI18n, PlatformStatusItem } from "../../types/index"
import { Icon } from "@iconify/vue"
import Button from "@/components/Button.vue"
import Tag from "@/components/Tag.vue"

interface Props {
  platforms: PlatformStatusItem[]
  /** 正在切换发布状态的平台 id */
  markingPlatform: string | null
  /** 正在执行「前往发布」的平台 id */
  publishGoLoading: string | null
  /** docAnalysis 分片 i18n（状态徽章与操作提示） */
  i18n: DocI18n
}

const props = defineProps<Props>()

const emit = defineEmits<{
  (e: "toggle", platform: PlatformStatusItem): void
  (e: "format"): void
  (e: "go", platform: PlatformStatusItem): void
}>()

/** 标记发布提示（{platform} 占位替换） */
function markTitle(platformName: string): string {
  return (props.i18n.markPublishedHint || "").replace("{platform}", platformName)
}

/** 取消发布提示（{platform} 占位替换） */
function unmarkTitle(platformName: string): string {
  return (props.i18n.unmarkPublishedHint || "").replace("{platform}", platformName)
}
</script>

<style lang="scss" scoped>
@use "../../styles/PlatformStatusList.scss";
</style>
