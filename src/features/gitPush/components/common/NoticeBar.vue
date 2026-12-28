<!-- gitPush 共享提示条：图标 + 文案 + 可选动作；语义色由 tone 修饰类承载 -->
<template>
  <div
    class="gp-notice"
    :class="{ 'gp-notice--error': tone === 'error' }"
    role="status"
  >
    <Icon
      :icon="icon"
      height="12"
      class="gp-notice__icon"
    />
    <span class="gp-notice__text">{{ text }}</span>
    <slot />
  </div>
</template>

<script setup lang="ts">
import { Icon } from "@iconify/vue"

withDefaults(defineProps<{
  /** 提示文案 */
  text: string
  /** 图标（默认警示图标；中性提示可传信息图标） */
  icon?: string
  /** 语义级别：取数 / 读取失败用 error，截断等普通提示用默认中性 */
  tone?: "info" | "error"
}>(), {
  icon: "mdi:alert-circle-outline",
  tone: "info",
})
</script>

<style lang="scss">
@use "../../styles/NoticeBar.scss";
</style>
