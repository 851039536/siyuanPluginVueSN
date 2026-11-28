<!-- 文档列表平台快捷过滤栏 - 单行横滚 chips + 当前过滤语义提示 -->
<template>
  <div class="platform-filter-bar">
    <div
      class="platform-filter-bar__scroller"
      role="group"
      :aria-label="i18n.platformFilter"
    >
      <Button
        v-for="platform in platforms"
        :key="platform.id"
        class="platform-chip"
        :class="{ 'platform-chip--active': platform.id === activeId }"
        variant="ghost"
        size="xsmall"
        dense
        :aria-pressed="platform.id === activeId"
        :title="unpublishedTitle(platform.name)"
        @click="emit('select', platform.id)"
      >
        {{ platform.name }}
        <span
          v-if="counts[platform.id]"
          class="platform-chip__badge"
        >{{ counts[platform.id] }}</span>
      </Button>
      <Button
        v-if="activeId"
        class="platform-chip__clear"
        variant="ghost"
        size="xsmall"
        dense
        icon="x"
        :title="i18n.clearPlatformFilter"
        @click="emit('select', activeId)"
      />
    </div>

    <!-- 当前过滤语义说明（激活时显示） -->
    <div
      v-if="activeId"
      class="platform-filter-hint"
    >
      <Icon
        icon="mdi:information-outline"
        :size="12"
      />
      <span>{{ i18n.pendingToPlatform }}<strong>{{ activeName }}</strong></span>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { DocI18n, PlatformMeta } from "../../types/index"
import { Icon } from "@iconify/vue"
import Button from "@/components/Button.vue"

interface Props {
  /** 可见平台（不含隐藏平台） */
  platforms: Pick<PlatformMeta, "id" | "name">[]
  /** 当前过滤平台 id（空串表示未过滤） */
  activeId: string
  /** 当前过滤平台显示名 */
  activeName: string
  /** 各平台待补发文档数 */
  counts: Record<string, number>
  /** docAnalysis 分片 i18n（无障碍标签与提示文案） */
  i18n: DocI18n
}

const props = defineProps<Props>()

const emit = defineEmits<{
  (e: "select", platformId: string): void
}>()

/** chip 悬停提示（{platform} 占位替换） */
function unpublishedTitle(platformName: string): string {
  return (props.i18n.viewUnpublishedTo || "").replace("{platform}", platformName)
}
</script>

<style lang="scss" scoped>
@use "../../styles/PlatformFilterBar.scss";
</style>
