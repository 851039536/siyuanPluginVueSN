<!-- 速记 — 最小化图标条（按住可拖动，点击展开，右上角未完成计数） -->
<template>
  <div class="mini-bar">
    <Button
      class="mini-bar__button"
      variant="ghost"
      size="small"
      icon="quickNote"
      :icon-size="16"
      :title="i18n.restore"
      :aria-label="i18n.restore"
      @pointerdown="emit('drag', $event)"
      @click="emit('restore')"
    />
    <!-- 未完成待办计数徽标（超过 99 折叠显示） -->
    <span
      v-if="count > 0"
      class="mini-bar__count"
      aria-hidden="true"
    >{{ count > 99 ? "99+" : count }}</span>
  </div>
</template>

<script setup lang="ts">
import type { QuickNoteI18n } from "../../types"
import Button from "@/components/Button.vue"

defineProps<{
  i18n: QuickNoteI18n
  /** 未完成待办数 */
  count: number
}>()

const emit = defineEmits<{
  /** 图标按住拖动（由 Manager 接管指针会话） */
  drag: [event: PointerEvent]
  /** 点击展开面板 */
  restore: []
}>()
</script>

<style scoped lang="scss">
@use "../../styles/MiniBar.scss";
</style>
