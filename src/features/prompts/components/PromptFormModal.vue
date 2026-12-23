<!--
  提示词库 — 添加/编辑表单弹窗（自包含：按 editingId 自行查数，保存直调 promptManager）
  外壳走共享 Dialog，表单控件走共享 Input / Textarea / Select / Label / Message。
-->
<template>
  <Teleport to="body">
    <Dialog
      :visible="show"
      :header="editingPrompt ? t.editPrompt : t.addPrompt"
      size="small"
      :style="{ width: '760px' }"
      :close-label="t.close"
      dismissable-mask
      @update:visible="emit('close')"
    >
      <div class="vp-form">
        <!-- 标题字段 -->
        <Input
          :model-value="form.title"
          size="small"
          :label="t.titleLabel"
          required
          autofocus
          :placeholder="t.titlePlaceholder"
          :error="titleError"
          @update:model-value="onTitleInput"
          @keydown.enter="handleSave"
        />

        <!-- 描述字段 -->
        <Textarea
          :model-value="form.description"
          size="small"
          :label="t.description"
          :placeholder="t.descriptionPlaceholder"
          :rows="3"
          @update:model-value="form.description = String($event ?? '')"
        />

        <!-- 分类字段（共享 Select 自带 label / aria） -->
        <Select
          :model-value="form.category"
          size="small"
          :label="t.category"
          required
          :options="categoryOptions"
          :aria-label="t.category"
          @update:model-value="(v) => form.category = v === null ? '' : String(v)"
        />

        <!-- 动态内容块编辑区 -->
        <div class="vp-content-editor">
          <Label size="small">
            {{ t.contents }}
          </Label>
          <div
            v-for="(block, index) in form.contents"
            :key="block.id"
            class="vp-content-editor-item"
          >
            <div class="vp-content-editor-inputs">
              <Input
                :model-value="block.label"
                size="small"
                :placeholder="t.contentLabelPlaceholder"
                :aria-label="`${t.contentLabel} ${index + 1}`"
                @update:model-value="block.label = String($event ?? '')"
              />
              <Textarea
                :model-value="block.text"
                size="small"
                :placeholder="t.contentPlaceholder"
                :rows="5"
                required
                :aria-label="`${t.content} ${index + 1}`"
                :error="index === 0 ? contentError : ''"
                @update:model-value="onContentInput(index, $event)"
              />
            </div>
            <div class="vp-content-editor-actions">
              <Button
                variant="ghost"
                icon="up"
                size="xsmall"
                :title="t.moveUp"
                :disabled="index === 0"
                @click="moveContentBlock(index, -1)"
              />
              <Button
                variant="ghost"
                icon="down"
                size="xsmall"
                :title="t.moveDown"
                :disabled="index === form.contents.length - 1"
                @click="moveContentBlock(index, 1)"
              />
              <Button
                variant="danger"
                icon="delete"
                size="xsmall"
                :title="t.removeContent"
                :disabled="form.contents.length <= 1"
                @click="removeContentBlock(index)"
              />
            </div>
          </div>
          <Button
            variant="secondary"
            icon="add"
            block
            :title="form.contents.length >= MAX_CONTENT_BLOCKS ? t.limitReached : t.addContentBlock"
            :disabled="form.contents.length >= MAX_CONTENT_BLOCKS"
            @click="addContentBlock"
          >
            {{ t.addContentBlock }}
          </Button>
        </div>

        <!-- 保存失败 / 上限：弹窗内可见（面板外层的 showMessage 会被遮罩盖住） -->
        <Message
          v-if="saveError"
          severity="error"
          closable
          :close-label="t.close"
          @close="saveError = ''"
        >
          {{ saveError }}
        </Message>
      </div>

      <template #footer>
        <Button
          variant="secondary"
          @click="emit('close')"
        >
          {{ t.cancel }}
        </Button>
        <Button
          variant="primary"
          :loading="saving"
          @click="handleSave"
        >
          {{ t.save }}
        </Button>
      </template>
    </Dialog>
  </Teleport>
</template>

<script setup lang="ts">
import type {
  CategoryManager,
  PromptsManager,
  Prompt,
  PromptContent,
} from "../types"
import {
  computed,
  reactive,
  ref,
  watch,
} from "vue"
import Button from "@/components/Button.vue"
import Dialog from "@/components/Dialog.vue"
import Input from "@/components/Input.vue"
import Label from "@/components/Label.vue"
import Message from "@/components/Message.vue"
import Select from "@/components/Select.vue"
import Textarea from "@/components/Textarea.vue"
import {
  MAX_CONTENT_BLOCKS,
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
  /** 正在编辑的提示词 id（null = 新增） */
  editingId: string | null
  promptManager: PromptsManager
  categoryManager: CategoryManager
  i18n?: Record<string, string>
}>()

const emit = defineEmits<{
  (e: "close"): void
}>()

const t = computed(() => resolvePromptsI18n(props.i18n))

// manager 内的 Ref 经 props 传入不会自动解包，统一以 computed 暴露
const editingPrompt = computed(() =>
  props.editingId
    ? props.promptManager.prompts.value.find((p) => p.id === props.editingId) ?? null
    : null,
)

/**
 * 表单可选分类 = 默认 + 用户自定义（排除筛选专用的"全部"伪分类）。
 * 使用 allCategories 保证内置 default 恒定在列，即使 categories 当前为空。
 */
const assignableCategories = computed(() =>
  props.categoryManager.allCategories.value.filter((c) => c.id !== PROMPTS_ALL_CATEGORY_ID),
)

/** 分类选项（值 = 分类 id，与 form.category 语义一致） */
const categoryOptions = computed(() =>
  assignableCategories.value.map((cat) => ({
    value: cat.id,
    label: cat.name,
  })),
)

const form = reactive<{
  title: string
  description: string
  contents: PromptContent[]
  category: string
}>({
  title: "",
  description: "",
  contents: [],
  category: "",
})

// --- 校验与提交态（错误就地显示，不走被遮罩盖住的全局 toast） ---
const titleError = ref("")
const contentError = ref("")
const saveError = ref("")
const saving = ref(false)

function resetFeedback(): void {
  titleError.value = ""
  contentError.value = ""
  saveError.value = ""
  saving.value = false
}

function initForm(): void {
  resetFeedback()
  if (editingPrompt.value) {
    const p = editingPrompt.value
    form.title = p.title
    form.description = p.description
    form.contents =
      p.contents && p.contents.length > 0
        ? p.contents.map((c) => ({ ...c }))
        : [createEmptyContentBlock()]
    form.category = p.category
  } else {
    form.title = ""
    form.description = ""
    form.contents = [createEmptyContentBlock()]
    // 回退到恒定存在的内置默认分类 id，不再指向可能已删除的 categories[0]
    form.category = assignableCategories.value.some((c) => c.id === PROMPTS_DEFAULT_CATEGORY_ID)
      ? PROMPTS_DEFAULT_CATEGORY_ID
      : assignableCategories.value[0]?.id || PROMPTS_DEFAULT_CATEGORY_ID
  }
}

watch(
  () => props.show,
  (v) => {
    if (v) initForm()
  },
  { immediate: true },
)

function createEmptyContentBlock(): PromptContent {
  return {
    id: genId("c"),
    label: "",
    text: "",
  }
}

function onTitleInput(value: string | number | null): void {
  form.title = String(value ?? "")
  titleError.value = ""
}

function onContentInput(index: number, value: string | number | null): void {
  form.contents[index].text = String(value ?? "")
  contentError.value = ""
}

function addContentBlock(): void {
  if (form.contents.length >= MAX_CONTENT_BLOCKS) return
  form.contents.push(createEmptyContentBlock())
}

function removeContentBlock(index: number): void {
  if (form.contents.length <= 1) return
  form.contents.splice(index, 1)
}

function moveContentBlock(index: number, direction: -1 | 1): void {
  const target = index + direction
  if (target < 0 || target >= form.contents.length) return
  const tmp = form.contents[index]
  form.contents[index] = form.contents[target]
  form.contents[target] = tmp
}

async function handleSave(): Promise<void> {
  if (saving.value) return
  titleError.value = form.title.trim() ? "" : t.value.titleRequired
  // 只过滤一次，复用结果，避免校验与实际保存内容漂移
  const validContents = form.contents.filter((c) => c.text.trim())
  contentError.value = validContents.length > 0 ? "" : t.value.contentRequired
  saveError.value = ""
  if (titleError.value || contentError.value) return

  const prompt: Prompt = {
    id: editingPrompt.value?.id || genId("p"),
    title: form.title.trim(),
    description: form.description.trim(),
    contents: validContents.map((c) => ({
      id: c.id,
      label: c.label.trim() || t.value.contentBlockLabel,
      text: c.text.trim(),
    })),
    category: form.category,
  }

  // 直接持久化：失败时 manager 已回滚内存态，弹窗保持打开供修改重试
  saving.value = true
  try {
    if (editingPrompt.value) {
      await props.promptManager.update(prompt)
    } else {
      await props.promptManager.add(prompt)
    }
  } catch (error) {
    // 上限与普通写入失败区分提示，避免"静默没保存"
    const isLimit = error instanceof Error && error.message === PROMPTS_LIMIT_ERROR
    saveError.value = isLimit ? t.value.limitReached : t.value.saveFailed
    return
  } finally {
    saving.value = false
  }
  emit("close")
}
</script>

<style lang="scss" scoped>
@use '../styles/PromptFormModal.scss';
</style>
