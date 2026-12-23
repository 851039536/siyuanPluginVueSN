<!--
  提示词库 — 分类管理弹窗（自包含：增删直调 categoryManager，删除前自行校验分类占用）
  外壳走共享 Dialog，控件走共享 Input / ColorField / Button / Message。
-->
<template>
  <Teleport to="body">
    <Dialog
      :visible="show"
      :header="t.manageCategories"
      size="small"
      :close-label="t.close"
      dismissable-mask
      @update:visible="emit('close')"
    >
      <!-- 新建分类表单 -->
      <div class="vp-category-form">
        <div class="vp-category-form-row">
          <Input
            class="vp-category-name-field"
            :model-value="form.name"
            size="small"
            :placeholder="t.categoryName"
            :aria-label="t.categoryName"
            :error="nameError"
            @update:model-value="onNameInput"
            @keydown.enter="handleAdd"
          />
          <ColorField
            class="vp-category-color-field"
            :model-value="form.color"
            :placeholder="t.categoryColor"
            @update:model-value="form.color = $event"
          />
          <Button
            variant="success"
            icon="add"
            :title="t.add"
            @click="handleAdd"
          >
            {{ t.add }}
          </Button>
        </div>
      </div>

      <!-- 分类列表：仅用户自定义分类（内置 default/all 由 manager 分离，不可删） -->
      <div
        class="vp-category-list"
        role="list"
      >
        <div
          v-for="cat in categories"
          :key="cat.id"
          class="vp-category-item"
          role="listitem"
        >
          <span
            class="vp-category-dot"
            :style="{ backgroundColor: cat.color }"
          />
          <span class="vp-category-name">{{ cat.name }}</span>
          <Button
            variant="danger"
            icon="delete"
            size="xsmall"
            :title="t.delete"
            :aria-label="`${t.delete}：${cat.name}`"
            @click="handleDelete(cat.id)"
          >
            {{ t.delete }}
          </Button>
        </div>
      </div>

      <!-- 失败 / 上限：弹窗内可见 -->
      <Message
        v-if="saveError"
        severity="error"
        closable
        :close-label="t.close"
        @close="saveError = ''"
      >
        {{ saveError }}
      </Message>
    </Dialog>
  </Teleport>
</template>

<script setup lang="ts">
import type {
  CategoryManager,
  PromptsManager,
  PromptCategory,
} from "../types"
import {
  computed,
  reactive,
  ref,
} from "vue"
import Button from "@/components/Button.vue"
import ColorField from "@/components/ColorField.vue"
import Dialog from "@/components/Dialog.vue"
import Input from "@/components/Input.vue"
import Message from "@/components/Message.vue"
import {
  DEFAULT_CATEGORY_COLOR,
  PROMPTS_ALL_CATEGORY_ID,
  PROMPTS_DEFAULT_CATEGORY_ID,
} from "../types"
import {
  genId,
  PROMPTS_LIMIT_ERROR,
  resolvePromptsI18n,
} from "../utils"

const props = defineProps<{
  show: boolean
  categoryManager: CategoryManager
  promptManager: PromptsManager
  i18n?: Record<string, string>
}>()

const emit = defineEmits<{
  (e: "close"): void
}>()

const t = computed(() => resolvePromptsI18n(props.i18n))

// manager 内的 Ref 经 props 传入不会自动解包，以 computed 暴露
const categories = computed(() => props.categoryManager.categories.value)

const form = reactive({
  name: "",
  color: DEFAULT_CATEGORY_COLOR,
})

const nameError = ref("")
const saveError = ref("")

/** 内置分类 id（禁止删除，双重保险：manager 层已拒绝，UI 层再拦截） */
const BUILTIN_IDS = new Set([PROMPTS_DEFAULT_CATEGORY_ID, PROMPTS_ALL_CATEGORY_ID])

function onNameInput(value: string | number | null): void {
  form.name = String(value ?? "")
  nameError.value = ""
}

async function handleAdd(): Promise<void> {
  nameError.value = form.name.trim() ? "" : t.value.categoryNameRequired
  saveError.value = ""
  if (nameError.value) return

  const newCategory: PromptCategory = {
    id: genId("cat"),
    name: form.name.trim(),
    color: form.color,
  }
  try {
    await props.categoryManager.add(newCategory)
  } catch (error) {
    // manager 已回滚内存态，提示后保留表单内容供重试；上限单独提示
    const isLimit = error instanceof Error && error.message === PROMPTS_LIMIT_ERROR
    saveError.value = isLimit ? t.value.limitReached : t.value.saveFailed
    return
  }
  form.name = ""
  form.color = DEFAULT_CATEGORY_COLOR
  nameError.value = ""
}

/** 删除分类：内置分类与有提示词占用的分类均拒绝删除 */
async function handleDelete(id: string): Promise<void> {
  if (BUILTIN_IDS.has(id)) return
  const hasPrompts = props.promptManager.prompts.value.some((p) => p.category === id)
  if (hasPrompts) {
    saveError.value = t.value.categoryNotEmpty
    return
  }
  try {
    await props.categoryManager.remove(id)
    saveError.value = ""
  } catch {
    saveError.value = t.value.saveFailed
  }
}
</script>

<style lang="scss" scoped>
@use '../styles/CategoryManageModal.scss';
</style>
