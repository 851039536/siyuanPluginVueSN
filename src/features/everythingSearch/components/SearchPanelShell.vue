<!-- Everything 搜索面板外壳：overlay 用共享 Dialog，tab 沿用外部页签标题栏（不套 Dialog） -->
<template>
  <Teleport
    to="body"
    :disabled="mode === 'tab'"
  >
    <!-- overlay 模态：遮罩 / 定位 / 关闭 / ESC / 焦点 / 过渡由共享 Dialog 承担 -->
    <Dialog
      v-if="mode === 'overlay'"
      class="vp-dialog"
      :visible="visible"
      size="small"
      header-size="small"
      :close-label="i18n.closeDialog"
      dismissable-mask
      @update:visible="onOverlayVisible"
    >
      <!-- 标题内容：共享 DialogHeading（关闭按钮由共享 Dialog 在动作区最后渲染） -->
      <template #header="{ headerId }">
        <DialogHeading
          class="vp-title"
          :title="i18n.title"
          :title-id="headerId"
        >
          <template #icon>
            <span
              class="vp-title__icon"
              aria-hidden="true"
            >⌘</span>
          </template>
        </DialogHeading>
      </template>
      <!-- 额外头部操作：在独立窗口打开（浮动窗口内隐藏） -->
      <template #header-actions>
        <Button
          v-if="!isFloating"
          class="vp-header__float"
          variant="ghost"
          text
          rounded
          size="xsmall"
          :title="i18n.openFloatingWindow"
          :aria-label="i18n.openFloatingWindow"
          @click="emit('openFloating')"
        >
          <svg
            class="vp-header__float-icon"
            aria-hidden="true"
          ><use xlink:href="#iconFloatingWindow" /></svg>
        </Button>
      </template>

      <slot />
    </Dialog>

    <!-- tab 页签：仍由外部壳提供标题栏，不强行套 Dialog -->
    <div
      v-else
      class="vp-search-tab-root"
    >
      <div class="vp-dialog vp-dialog--tab">
        <div class="vp-header">
          <DialogHeader :i18n="i18n" />
          <div class="vp-header__actions">
            <Button
              v-if="!isFloating"
              class="vp-header__float"
              variant="ghost"
              text
              rounded
              size="xsmall"
              :title="i18n.openFloatingWindow"
              :aria-label="i18n.openFloatingWindow"
              @click="emit('openFloating')"
            >
              <svg
                class="vp-header__float-icon"
                aria-hidden="true"
              ><use xlink:href="#iconFloatingWindow" /></svg>
            </Button>
          </div>
        </div>

        <slot />
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import Button from "@/components/Button.vue"
import Dialog from "@/components/Dialog.vue"
import DialogHeading from "@/components/DialogHeading.vue"
import DialogHeader from "./DialogHeader.vue"

interface Props {
  /** 承载模式：overlay = 共享 Dialog 弹窗；tab = 独立窗口页签 */
  mode?: "overlay" | "tab"
  /** overlay 模式受控显示 */
  visible?: boolean
  /** everythingSearch 命名空间的 i18n 文案 */
  i18n: Record<string, string>
  /** 是否运行在独立浮动窗口中（浮动窗口内隐藏"在独立窗口打开"按钮） */
  isFloating?: boolean
}

withDefaults(defineProps<Props>(), {
  mode: "overlay",
  visible: false,
  isFloating: false,
})

const emit = defineEmits<{
  (e: "update:visible", value: boolean): void
  (e: "openFloating"): void
}>()

/** 共享 Dialog 的关闭请求（关闭按钮 / Esc / 遮罩）统一回写 visible=false */
const onOverlayVisible = (value: boolean) => {
  if (!value) emit("update:visible", false)
}
</script>

<style lang="scss">
@use "../styles/index.scss";
</style>
