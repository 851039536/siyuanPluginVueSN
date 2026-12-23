<!-- 面板标题内容：品牌图标 + 标题（overlay / tab 双模式共用共享 DialogHeading；操作与关闭由外壳承担） -->
<template>
  <DialogHeading
    class="vp-title"
    :title="i18n.title"
    :title-id="titleId"
  >
    <template #icon>
      <span
        class="vp-title__icon"
        aria-hidden="true"
      >⌘</span>
    </template>
  </DialogHeading>
</template>

<script setup lang="ts">
import DialogHeading from "@/components/DialogHeading.vue"

interface Props {
  /** everythingSearch 命名空间的 i18n 文案 */
  i18n: Record<string, string>
  /** 标题元素 id（overlay 模式下由共享 Dialog 的 #header 作用域传入，供 aria-labelledby 关联） */
  titleId?: string
}

defineProps<Props>()
</script>

<style scoped lang="scss">
@use "../styles/DialogHeader.scss";
</style>
