<!-- 弹层标题内容：图标 + 不换行的标题 + 让位的上下文（只负责左侧内容，行布局与关闭由 Dialog / Drawer 承担） -->
<template>
  <div class="si-dialog-heading">
    <span
      v-if="icon || $slots.icon"
      class="si-dialog-heading__icon"
    >
      <slot name="icon">
        <IconWrapper
          v-if="icon"
          :name="icon"
          :size="iconSize"
          aria-hidden="true"
        />
      </slot>
    </span>
    <span
      :id="titleId"
      class="si-dialog-heading__title"
      :title="title || undefined"
    >
      <slot name="title">{{ title }}</slot>
    </span>
    <span
      v-if="context || $slots.context"
      class="si-dialog-heading__context"
      :title="contextTitle || context || undefined"
    >
      <slot name="context">{{ context }}</slot>
    </span>
  </div>
</template>

<script setup lang="ts">
import type { IconKey } from "./kit/icons"
import IconWrapper from "./IconWrapper.vue"

interface Props {
  /** 标题文本（也可用 `title` 插槽替换文本内容，保留标题的单行省略规则） */
  title?: string
  /** 标题元素 id，供 `Dialog` / `Drawer` 的 `aria-labelledby` 关联 */
  titleId?: string
  /** 标题前的装饰图标 */
  icon?: IconKey
  /** 图标边长，默认随标题字号；传数字按像素处理 */
  iconSize?: string | number
  /** 项目名、文件路径、区间等上下文；空间不足时优先省略 */
  context?: string
  /** 上下文的完整提示文本（默认与 `context` 相同；可放更长的路径或说明） */
  contextTitle?: string
}

withDefaults(defineProps<Props>(), {
  title: "",
  iconSize: 12,
})
</script>

<style scoped lang="scss">
@use "./styles/DialogHeading.scss";
</style>
