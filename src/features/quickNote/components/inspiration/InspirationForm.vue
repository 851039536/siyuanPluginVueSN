<!-- 速记 — 灵感新增表单 + 标签筛选栏 -->
<template>
  <div
    :ref="setFormRef"
    class="qn-insp-form"
  >
    <!-- 新增表单 -->
    <div class="qn-insp-form__add">
      <div class="qn-insp-form__input-row">
        <!-- 内容输入框（Ctrl/⌘+Enter 快速添加） -->
        <Textarea
          v-model="content"
          class="qn-insp-form__textarea"
          size="small"
          :rows="expanded ? 2 : 1"
          :placeholder="i18n.inspPlaceholder"
          :aria-label="i18n.inspPlaceholder"
          @focus="expanded = true"
          @blur="handleBlurCollapse"
          @keydown="handleKeydown"
        />
        <!-- 次要字段展开/收起（收起态仅保留单行输入） -->
        <Button
          class="qn-insp-form__expand-btn"
          variant="ghost"
          size="small"
          :icon="expanded ? 'chevronUp' : 'chevronDown'"
          :title="expanded ? i18n.formCollapse : i18n.formExpand"
          :aria-expanded="expanded"
          @click="expanded = !expanded"
        />
      </div>
      <div
        v-show="expanded"
        class="qn-insp-form__row"
      >
        <!-- 标签输入 -->
        <Input
          class="qn-insp-form__tag-input"
          :model-value="tags"
          size="small"
          :placeholder="i18n.tagsPlaceholder"
          :aria-label="i18n.tagsPlaceholder"
          @update:model-value="handleTagsInput"
        />
        <!-- AI 润色按钮 -->
        <Button
          class="qn-insp-form__polish"
          variant="ghost"
          size="small"
          icon="sparkles"
          :disabled="!canPolish"
          :title="i18n.polish"
          :aria-label="i18n.polish"
          @click="handlePolish"
        />
        <!-- 添加按钮 -->
        <Button
          class="qn-insp-form__add-btn"
          variant="primary"
          size="small"
          icon="plus"
          :disabled="!content.trim()"
          :title="i18n.add"
          :aria-label="i18n.add"
          @click="handleAdd"
        />
      </div>
    </div>

    <!-- 标签筛选栏（一组互斥选项：Button 分组 + aria-pressed） -->
    <div
      v-if="allTags.length > 0"
      class="qn-insp-form__filter"
    >
      <Button
        class="qn-insp-form__filter-tag"
        size="xsmall"
        :variant="activeTag === null ? 'primary' : 'secondary'"
        :outlined="activeTag !== null"
        :aria-pressed="activeTag === null"
        @click="emit('selectTag', null)"
      >
        {{ i18n.allTags }}
      </Button>
      <Button
        v-for="tag in allTags"
        :key="tag"
        class="qn-insp-form__filter-tag"
        size="xsmall"
        :variant="activeTag === tag ? 'primary' : 'secondary'"
        :outlined="activeTag !== tag"
        :aria-pressed="activeTag === tag"
        @click="emit('selectTag', tag)"
      >
        #{{ tag }}
      </Button>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { PolishFn } from "../../composables/useAiPolish"
/**
 * 速记功能 — 灵感新增表单 + 标签筛选栏
 * 自包含表单状态：内容草稿、标签输入；AI 润色函数由父层注入（polish prop）；
 * 标签筛选栏内联于此（全部/各标签），选中状态由父层 activeTag 注入
 */
import type { QuickNoteI18n } from "../../types"
import {
  computed,
  ref,
} from "vue"
import Button from "@/components/Button.vue"
import Input from "@/components/Input.vue"
import Textarea from "@/components/Textarea.vue"
import { useAutoCollapse } from "../../composables/useAutoCollapse"
import {
  createPolishHandler,
  handleSubmitShortcut,
} from "../../utils"

const props = defineProps<{
  /** 全量标签（供筛选栏渲染） */
  allTags: string[]
  /** 当前选中标签（null = 全部） */
  activeTag: string | null
  i18n: QuickNoteI18n
  /** AI 润色进行中（父层唯一实例的并发锁状态，供按钮 disabled） */
  polishing: boolean
  /** AI 润色函数（父层唯一实例注入） */
  polish: PolishFn
}>()

const emit = defineEmits<{
  add: [content: string, tags: string]
  selectTag: [tag: string | null]
}>()

const content = ref("")
const tags = ref("")

/** 次要字段（标签/润色/添加）展开态与失焦收起（三个表单共用逻辑） */
const {
  expanded,
  setFormRef,
  handleBlurCollapse,
} = useAutoCollapse(() => !!content.value.trim())

/** AI 润色可用性（空内容或润色中禁用） */
const canPolish = computed(() => !!content.value.trim() && !props.polishing)

/** AI 润色：流式回填内容草稿，失败恢复原稿并提示 */
const handlePolish = createPolishHandler(props.polish, () => props.polishing, content, props.i18n)

/** 标签输入回写（Input 允许 number/null，统一收窄为字符串） */
const handleTagsInput = (value: string | number | null): void => {
  tags.value = value === null ? "" : String(value)
}

/** 添加灵感：空内容忽略，提交后清空草稿 */
const handleAdd = (): void => {
  if (!content.value.trim()) return
  emit("add", content.value, tags.value)
  content.value = ""
  tags.value = ""
}

/** Ctrl/⌘+Enter 快速添加 */
const handleKeydown = (event: KeyboardEvent): void => {
  handleSubmitShortcut(event, handleAdd)
}
</script>

<style scoped lang="scss">
@use "../../styles/InspirationForm.scss";
</style>
