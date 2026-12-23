<!-- 重命名弹窗：只改文件名（同目录），扩展名缺失自动补全，非法字符由父层校验 -->
<template>
  <Teleport to="body">
    <Dialog
      :visible="true"
      class="rm-rename"
      :close-label="i18n.cancel"
      dismissable-mask
      @update:visible="emit('cancel')"
    >
      <!-- 弹窗头部：标题由 DialogHeading 排布，关闭由共享动作区渲染 -->
      <template #header="{ headerId }">
        <DialogHeading
          :title="i18n.renameTitle"
          :title-id="headerId"
        />
      </template>

      <div class="rm-rename__body">
        <div
          class="rm-rename__path"
          :title="item.path"
        >
          {{ item.path }}
        </div>
        <input
          ref="inputRef"
          v-model="name"
          class="rm-rename__input"
          type="text"
          :placeholder="i18n.renamePlaceholder"
          @keyup.enter="submit"
        >
        <div
          v-if="error"
          class="rm-rename__error"
        >
          {{ error }}
        </div>
        <div
          v-else
          class="rm-rename__hint"
        >
          {{ i18n.renameAutoExt }}
        </div>
      </div>

      <template #footer>
        <button
          class="rm-rename__btn"
          @click="emit('cancel')"
        >
          {{ i18n.cancel }}
        </button>
        <button
          class="rm-rename__btn is-primary"
          :disabled="!name.trim()"
          @click="submit"
        >
          {{ i18n.rename }}
        </button>
      </template>
    </Dialog>
  </Teleport>
</template>

<script setup lang="ts">
import type {
  AssetItem,
  ResourceManagerI18n,
} from "../types"
import {
  nextTick,
  onMounted,
  ref,
} from "vue"
import Dialog from "@/components/Dialog.vue"
import DialogHeading from "@/components/DialogHeading.vue"

interface Props {
  i18n: ResourceManagerI18n
  item: AssetItem
  /** 父层校验失败的原因（空串 = 无错误） */
  error: string
}

interface Emits {
  (e: "confirm", name: string): void
  (e: "cancel"): void
}

const props = defineProps<Props>()
const emit = defineEmits<Emits>()

const inputRef = ref<HTMLInputElement | null>(null)
const name = ref(props.item.name)

onMounted(async () => {
  await nextTick()
  const input = inputRef.value
  if (!input) return
  input.focus()
  // 默认只选中主名，扩展名保留，避免用户误改导致图片失效
  const dot = name.value.lastIndexOf(".")
  input.setSelectionRange(0, dot > 0 ? dot : name.value.length)
})

function submit() {
  if (!name.value.trim()) return
  emit("confirm", name.value)
}
</script>

<style scoped lang="scss">
@use "../styles/RenameAsset.scss";
</style>
