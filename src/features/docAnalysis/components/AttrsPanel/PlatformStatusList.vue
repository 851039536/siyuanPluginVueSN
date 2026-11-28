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
      :title="platform.published ? `点击取消 ${platform.name} 发布状态` : `点击标记 ${platform.name} 已发布`"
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
        {{ platform.published ? "已发布" : "未发布" }}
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
          title="排版发布：在编辑器内格式化后复制发布"
          @click.stop="emit('format')"
        />
        <Button
          variant="primary"
          size="xsmall"
          dense
          icon="openInNew"
          :loading="publishGoLoading === platform.id"
          title="复制标题和内容后前往发布"
          @click.stop="emit('go', platform)"
        />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { PlatformStatusItem } from "../../types/index"
import { Icon } from "@iconify/vue"
import Button from "@/components/Button.vue"
import Tag from "@/components/Tag.vue"

interface Props {
  platforms: PlatformStatusItem[]
  /** 正在切换发布状态的平台 id */
  markingPlatform: string | null
  /** 正在执行「前往发布」的平台 id */
  publishGoLoading: string | null
}

defineProps<Props>()

const emit = defineEmits<{
  (e: "toggle", platform: PlatformStatusItem): void
  (e: "format"): void
  (e: "go", platform: PlatformStatusItem): void
}>()
</script>

<style lang="scss" scoped>
@use "../../styles/PlatformStatusList.scss";
</style>
