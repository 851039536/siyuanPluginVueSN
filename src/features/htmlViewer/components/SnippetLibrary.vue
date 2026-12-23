<!-- HTML展示 - 片段库浏览弹窗（分类筛选/搜索/卡片网格） -->
<template>
  <Teleport to="body">
    <Dialog
      class="html-viewer-dialog"
      :visible="visible"
      size="large"
      :close-on-escape="closeOnEscape"
      dismissable-mask
      @update:visible="emit('update:visible', $event)"
    >
      <template #header="{ headerId }">
        <DialogHeading
          title="HTML 片段库"
          :title-id="headerId"
        >
          <template #icon>
            <Icon
              icon="mdi:folder"
              height="16"
            />
          </template>
        </DialogHeading>
      </template>
      <div class="dialog-body">
        <!-- 分类筛选 -->
        <div class="category-filter">
          <div class="category-chips">
            <button
              v-for="cat in allCategoryChips"
              :key="cat.id"
              class="category-chip"
              :class="{ active: selectedCategory === cat.id }"
              :style="{ '--cat-color': cat.color }"
              @click="selectedCategory = cat.id"
            >
              <span
                class="chip-dot"
                :style="{ backgroundColor: cat.color }"
              ></span>
              {{ cat.name }}
            </button>
          </div>
          <Button
            icon="settings"
            variant="ghost"
            size="xsmall"
            title="管理分类"
            @click="emit('manage-categories')"
          />
        </div>

        <!-- 搜索 -->
        <div class="snippet-controls">
          <IconWrapper
            name="search"
            :size="16"
            class="search-icon"
          />
          <Input
            v-model="searchQuery"
            type="text"
            placeholder="搜索片段名称..."
            size="xsmall"
          />
          <Button
            icon="add"
            variant="primary"
            size="xsmall"
            @click="emit('create-snippet')"
          >
            新建片段
          </Button>
        </div>

        <!-- 片段列表 -->
        <div class="snippet-grid">
          <div
            v-for="snippet in filteredSnippets"
            :key="snippet.id"
            class="snippet-card"
          >
            <div class="snippet-header">
              <h3>{{ snippet.name }}</h3>
              <span
                class="snippet-category-tag"
                :style="{
                  backgroundColor: `${getCategoryById(snippet.category)?.color}20`,
                  color: getCategoryById(snippet.category)?.color,
                }"
              >
                {{ getCategoryById(snippet.category)?.name || '未分类' }}
              </span>
            </div>
            <div class="snippet-preview-mini">
              <iframe
                class="mini-preview-iframe"
                sandbox="allow-scripts"
                :srcdoc="getPreviewHtml(snippet.content)"
              ></iframe>
            </div>
            <div class="snippet-meta">
              <span class="snippet-time">{{ formatTime(snippet.updatedAt) }}</span>
            </div>
            <div class="snippet-actions">
              <Button
                variant="ghost"
                size="xsmall"
                @click="emit('load-snippet', snippet)"
              >
                加载
              </Button>
              <Button
                variant="ghost"
                size="xsmall"
                @click="emit('edit-snippet', snippet)"
              >
                编辑
              </Button>
              <Button
                icon="delete"
                variant="ghost"
                size="xsmall"
                title="删除"
                @click="emit('delete-snippet', snippet.id)"
              />
            </div>
          </div>

          <div
            v-if="filteredSnippets.length === 0"
            class="no-snippets"
          >
            {{ searchQuery ? '未找到匹配的片段' : '暂无HTML片段，点击新建' }}
          </div>
        </div>
      </div>
    </Dialog>
  </Teleport>
</template>

<script setup lang="ts">
import type {
  HtmlCategory,
  HtmlSnippet,
} from "../types"
import {
  computed,
  ref,
} from "vue"
import { Icon } from "@iconify/vue"
import Button from "@/components/Button.vue"
import Dialog from "@/components/Dialog.vue"
import DialogHeading from "@/components/DialogHeading.vue"
import IconWrapper from "@/components/IconWrapper.vue"
import Input from "@/components/Input.vue"

interface Props {
  visible: boolean
  snippets: HtmlSnippet[]
  categories: HtmlCategory[]
  /** 是否响应 Esc 关闭（由主弹窗按子弹窗层级传入，默认开启） */
  closeOnEscape?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  closeOnEscape: true,
})

const emit = defineEmits<{
  (e: "update:visible", value: boolean): void
  (e: "load-snippet", snippet: HtmlSnippet): void
  (e: "edit-snippet", snippet: HtmlSnippet): void
  (e: "delete-snippet", id: string): void
  (e: "create-snippet"): void
  (e: "manage-categories"): void
}>()

const selectedCategory = ref("all")
const searchQuery = ref("")

const allCategoryChips = computed(() => [
  {
    id: "all",
    name: "全部",
    color: "#b0aea5",
  },
  ...props.categories,
])

const categoriesMap = computed(() => {
  const map = new Map<string, HtmlCategory>()
  for (const cat of props.categories) {
    map.set(cat.id, cat)
  }
  return map
})

const getCategoryById = (id: string): HtmlCategory | undefined => {
  return categoriesMap.value.get(id)
}

const filteredSnippets = computed(() => {
  let result = props.snippets
  if (selectedCategory.value !== "all") {
    result = result.filter((s) => s.category === selectedCategory.value)
  }
  if (searchQuery.value) {
    const q = searchQuery.value.toLowerCase()
    result = result.filter((s) => s.name.toLowerCase().includes(q))
  }
  return result
})

function formatTime(timestamp: number): string {
  const d = new Date(timestamp)
  return d.toLocaleDateString("zh-CN", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })
}

// 缩略预览的独立文档样式：经 iframe srcdoc 注入，与插件样式表完全隔离，无法引用 SCSS Token
const PREVIEW_DOC_STYLE =
  "<style>body{margin:0;padding:4px;overflow:hidden;pointer-events:none;font-size:12px;}</style>"

function getPreviewHtml(content: string): string {
  return `${PREVIEW_DOC_STYLE}${content}`
}
</script>

<style lang="scss">
@use '../styles/index.scss';
</style>
