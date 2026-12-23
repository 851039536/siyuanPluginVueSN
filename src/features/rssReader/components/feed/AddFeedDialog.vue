<!--
  RSS 添加订阅源对话框 — 输入 URL 与分组后调用添加逻辑
-->
<template>
  <Teleport to="body">
    <Dialog
      :visible="true"
      class="rss-add-dialog"
      :close-label="i18n.cancel"
      :dismissable-mask="!adding"
      :close-on-escape="!adding"
      @update:visible="handleDialogVisible"
    >
      <!-- 标题行：标题由 DialogHeading 排布，关闭由共享动作区渲染 -->
      <template #header="{ headerId }">
        <DialogHeading
          :title="i18n.addFeed"
          :title-id="headerId"
        />
      </template>
      <!-- 添加中禁止关闭：在共享动作位内覆盖关闭按钮并置为 disabled -->
      <template #closebutton>
        <Button
          variant="ghost"
          size="small"
          icon="close"
          :aria-label="i18n.cancel"
          :title="i18n.cancel"
          :disabled="adding"
          @click="handleClose"
        />
      </template>

      <div class="dialog-body">
        <div class="form-group">
          <!-- 订阅地址标签 -->
          <label>{{ i18n.feedUrl }}</label>
          <input
            v-model="url"
            :placeholder="i18n.feedUrlPlaceholder"
            @keydown.enter="handleAddFeed"
          >
          <!-- 提示："支持RSS 2.0和Atom格式的订阅地址" -->
          <div class="hint">
            {{ i18n.feedUrlHint }}
          </div>
        </div>
        <div class="form-group">
          <!-- 分组标签 -->
          <label>{{ i18n.feedGroup }}</label>
          <input
            v-model="group"
            :placeholder="i18n.feedGroupPlaceholder"
            @keydown.enter="handleAddFeed"
          >
        </div>
      </div>

      <template #footer>
        <!-- 取消按钮 -->
        <Button
          variant="secondary"
          size="small"
          :disabled="adding"
          @click="handleClose"
        >
          {{ i18n.cancel }}
        </Button>
        <Button
          variant="primary"
          size="small"
          :disabled="!url.trim() || adding"
          @click="handleAddFeed"
        >
          <!-- 添加/添加中按钮文案 -->
          {{ adding ? i18n.adding : i18n.add }}
        </Button>
      </template>
    </Dialog>
  </Teleport>
</template>

<script setup lang="ts">
import { ref } from "vue"
import Button from "@/components/Button.vue"
import Dialog from "@/components/Dialog.vue"
import DialogHeading from "@/components/DialogHeading.vue"

interface Props {
  i18n: Record<string, string>
  adding: boolean
}

const props = defineProps<Props>()

const emit = defineEmits<{
  close: []
  submit: [url: string, group: string | undefined]
}>()

const url = ref("")
const group = ref("")

function handleAddFeed() {
  if (!url.value.trim() || props.adding) return
  emit("submit", url.value, group.value || undefined)
}

function handleClose() {
  if (props.adding) return
  emit("close")
}

function handleDialogVisible(visible: boolean) {
  if (visible) return
  handleClose()
}
</script>

<style lang="scss">
/* 仅引组件自身样式；全局基座由 index.vue 统一引入一次（避免重复输出） */
@use "../../styles/AddFeedDialog.scss";
</style>
