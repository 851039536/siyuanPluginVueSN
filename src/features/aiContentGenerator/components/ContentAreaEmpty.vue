<!-- 空状态引导：自动识别提示 -->
<template>
  <div class="empty-state">
    <IconWrapper
      name="sparkles"
      :size="48"
      class="empty-icon"
    />
    <p class="empty-title">
      <!-- 空状态标题：与功能显示名一致（"AI信息生成"） -->
      {{ i18n.aiContentGenerator }}
    </p>
    <!-- 空态提示："打开文档后自动识别当前页面；也可直接提问或选择技能" -->
    <p class="empty-hint">{{ i18n.emptyHint }}</p>
  </div>
</template>

<script setup lang="ts">
import IconWrapper from "@/components/IconWrapper.vue"

defineProps<{
  /** 国际化文案 */
  i18n: Record<string, string>
}>()
</script>

<style scoped lang="scss">
@use "../styles/ContentAreaEmpty.scss" as *;
</style>
