<!-- 速记 — 灵感单条目（标签、长文折叠、编辑态与 AI 润色） -->
<template>
  <div class="qn-insp-item">
    <!-- 展示态 -->
    <template v-if="!editing">
      <div class="qn-insp-item__tags">
        <!-- 标签徽章（点击按标签筛选；Tag 根为 div，加 button 语义与键盘事件） -->
        <Tag
          v-for="tag in item.tags"
          :key="tag"
          class="qn-insp-item__tag"
          size="xsmall"
          variant="info"
          role="button"
          tabindex="0"
          :aria-label="`${i18n.filterByTag}: ${tag}`"
          @click="emit('filterTag', tag)"
          @keydown.enter.prevent="emit('filterTag', tag)"
          @keydown.space.prevent="emit('filterTag', tag)"
        >#{{ tag }}</Tag>
      </div>
      <div
        class="qn-insp-item__content"
        :class="{ 'qn-insp-item__content--expanded': contentExpanded }"
      >
        {{ item.content }}
      </div>
      <!-- 长文折叠开关（超过阈值才渲染，正文默认最多 6 行） -->
      <Button
        v-if="isLongContent"
        class="qn-insp-item__more"
        variant="ghost"
        size="xsmall"
        @click="contentExpanded = !contentExpanded"
      >
        {{ contentExpanded ? i18n.showLess : i18n.showMore }}
      </Button>
      <!-- 元信息 + 操作 -->
      <div class="qn-insp-item__footer">
        <!-- 创建时间 -->
        <span class="qn-insp-item__meta">{{ i18n.createdAt }} {{ formatShortDateTime(item.createdAt) }}</span>
        <div class="qn-insp-item__actions">
          <ItemActions
            :i18n="i18n"
            @edit="startEdit"
            @remove="emit('remove')"
          />
        </div>
      </div>
    </template>

    <!-- 编辑态 -->
    <template v-else>
      <div class="qn-insp-item__edit">
        <Textarea
          ref="editorRef"
          v-model="editDraft"
          class="qn-insp-item__textarea"
          size="small"
          :rows="2"
          :placeholder="i18n.inspContentPlaceholder"
          :aria-label="i18n.inspContentPlaceholder"
          @keydown="handleEditKeydown"
        />
        <!-- 标签输入 -->
        <Input
          class="qn-insp-item__tag-input"
          :model-value="editTags"
          size="small"
          :placeholder="i18n.tagsPlaceholder"
          :aria-label="i18n.tagsPlaceholder"
          @update:model-value="handleEditTagsInput"
        />
        <div class="qn-insp-item__edit-actions">
          <!-- AI 润色按钮 -->
          <Button
            variant="ghost"
            size="small"
            icon="sparkles"
            :disabled="!editDraft.trim() || polishing"
            :title="i18n.polish"
            :aria-label="i18n.polish"
            @click="handlePolishEdit"
          />
          <!-- 保存按钮 -->
          <Button
            variant="primary"
            size="small"
            icon="check"
            :disabled="!editDraft.trim()"
            :title="i18n.save"
            :aria-label="i18n.save"
            @click="confirmEdit"
          />
          <!-- 取消按钮 -->
          <Button
            variant="secondary"
            outlined
            size="small"
            icon="close"
            :title="i18n.cancel"
            :aria-label="i18n.cancel"
            @click="cancelEdit"
          />
        </div>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import type { PolishFn } from "../../composables/useAiPolish"
/**
 * 速记功能 — 灵感单条目组件
 * 展示标签与内容；编辑态持有草稿并完成 AI 润色回填（润色函数由父层注入），
 * 更新/删除仅 emit 事件（存储由父 composable 统一处理）
 */
import type {
  InspirationItem,
  QuickNoteI18n,
} from "../../types"
import {
  computed,
  nextTick,
  ref,
} from "vue"
import Button from "@/components/Button.vue"
import Input from "@/components/Input.vue"
import Tag from "@/components/Tag.vue"
import Textarea from "@/components/Textarea.vue"
import ItemActions from "../common/ItemActions.vue"
import { formatShortDateTime } from "../../pureUtils"
import { createPolishHandler } from "../../utils"

const props = defineProps<{
  item: InspirationItem
  i18n: QuickNoteI18n
  /** AI 润色进行中（父层唯一实例的并发锁状态，供按钮 disabled） */
  polishing: boolean
  /** AI 润色函数（父层唯一实例注入） */
  polish: PolishFn
}>()

const emit = defineEmits<{
  update: [content: string, tags: string]
  remove: []
  filterTag: [tag: string]
}>()

const editing = ref(false)
const editDraft = ref("")
const editTags = ref("")
const editorRef = ref<InstanceType<typeof Textarea> | null>(null)
/** 触发折叠开关的正文长度阈值（纯字符阈值，不做 DOM 测量） */
const LONG_CONTENT_THRESHOLD = 120
/** 长文折叠开关状态（默认折叠为 6 行） */
const contentExpanded = ref(false)

/** 正文是否超过折叠阈值 */
const isLongContent = computed(() => props.item.content.length > LONG_CONTENT_THRESHOLD)

/** AI 润色编辑内容：流式回填草稿（保存仍由用户触发） */
const handlePolishEdit = createPolishHandler(
  props.polish,
  () => props.polishing,
  editDraft,
  props.i18n,
)

/** 标签输入回写（Input 允许 number/null，统一收窄为字符串） */
const handleEditTagsInput = (value: string | number | null): void => {
  editTags.value = value === null ? "" : String(value)
}

/** 进入编辑态：回填草稿并聚焦正文 */
const startEdit = async (): Promise<void> => {
  editDraft.value = props.item.content
  editTags.value = props.item.tags.join("、")
  editing.value = true
  await nextTick()
  editorRef.value?.focus()
}

/** 保存编辑（空内容忽略） */
const confirmEdit = (): void => {
  if (!editDraft.value.trim()) return
  emit("update", editDraft.value, editTags.value)
  editing.value = false
}

/** 取消编辑（草稿保留，下次进入编辑态重新回填） */
const cancelEdit = (): void => {
  editing.value = false
}

/** 编辑态快捷键：Ctrl/⌘+Enter 保存，Esc 取消 */
const handleEditKeydown = (event: KeyboardEvent): void => {
  if (event.key === "Escape") {
    event.preventDefault()
    cancelEdit()
    return
  }
  if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
    event.preventDefault()
    confirmEdit()
  }
}
</script>

<style scoped lang="scss">
@use "../../styles/InspirationItem.scss";
</style>
