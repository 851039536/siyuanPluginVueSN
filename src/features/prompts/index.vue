<!--
  提示词库主面板 — 面板只做布局：外框（描边/圆角/底色）由 createModalVueApp 的宿主容器提供。
  二级界面（表单 / 分类管理 / 删除确认）全部走共享 Dialog / ConfirmDialog，且与面板同级，
  避免弹窗 Esc 冒泡到面板把整层一起关掉。
-->
<template>
  <!-- 主面板 -->
  <div
    v-if="showModal"
    class="vp-panel"
    @keydown.escape="closeModal"
  >
    <div class="vp-panel-header">
      <div class="vp-panel-title">
        <IconWrapper
          name="starCircle"
          :size="20"
          class="vp-panel-icon"
        />
        <h2>{{ t.title }}</h2>
      </div>
      <div class="vp-panel-actions">
        <Button
          variant="ghost"
          size="xsmall"
          icon="listBulleted"
          :title="t.manageCategories"
          :aria-label="t.manageCategories"
          @click="showCategoryManage = true"
        />
        <Button
          variant="ghost"
          icon="close"
          size="xsmall"
          :title="t.close"
          :aria-label="t.close"
          @click="closeModal"
        />
      </div>
    </div>

    <!-- 面板内反馈：思源 toast 的层级低于面板遮罩，关键结果必须在这里可见 -->
    <Message
      v-if="feedback"
      :key="feedbackKey"
      class="vp-feedback"
      :severity="feedback.severity"
      :life="MSG_DURATION.LONG"
      closable
      :close-label="t.close"
      @close="feedback = null"
    >
      {{ feedback.text }}
    </Message>

    <PromptsGrid
      :filtered-prompts="filteredPrompts"
      :all-categories="allCategories"
      :selected-category="selectedCategory"
      :search-query="searchQuery"
      :category-counts="categoryCounts"
      :loading="loading"
      :i18n="t"
      @update:searchQuery="searchQuery = $event"
      @selectCategory="selectedCategory = $event"
      @manageCategories="showCategoryManage = true"
      @addPrompt="showAddModal = true; editingId = null"
      @editPrompt="(p: Prompt) => { editingId = p.id; showAddModal = true }"
      @requestDelete="requestDelete"
      @copyContent="copyContent"
    />
  </div>

  <!-- 添加/编辑弹窗（自包含） -->
  <PromptFormModal
    :show="showAddModal"
    :editing-id="editingId"
    :prompt-manager="promptsManager"
    :category-manager="categoryManager"
    :i18n="t"
    @close="closeAddModal"
  />

  <!-- 分类管理弹窗（自包含） -->
  <CategoryManageModal
    :show="showCategoryManage"
    :category-manager="categoryManager"
    :prompt-manager="promptsManager"
    :i18n="t"
    @close="showCategoryManage = false"
  />

  <!-- 删除确认（共享 ConfirmDialog；内容带被删标题） -->
  <Teleport to="body">
    <ConfirmDialog
      :visible="deleteTarget !== null"
      :header="t.deleteConfirmTitle"
      accept-severity="danger"
      :accept-label="t.deleteConfirmOK"
      :reject-label="t.cancel"
      :accept-loading="deleting"
      :close-label="t.close"
      :aria-label="t.deleteConfirmTitle"
      @confirm="confirmDelete"
      @cancel="deleteTarget = null"
    >
      <div class="vp-delete-msg">
        <p class="vp-delete-msg__title">
          {{ deleteTarget?.title }}
        </p>
        <p class="vp-delete-msg__text">
          {{ t.deleteConfirmMsg }}
        </p>
      </div>
    </ConfirmDialog>
  </Teleport>
</template>

<script setup lang="ts">
import type { Plugin } from "siyuan"
import type {
  PromptsFeedback,
  Prompt,
  PromptDisplay,
} from "./types"
import {
  computed,
  onMounted,
  onUnmounted,
  ref,
  shallowRef,
  watch,
} from "vue"
import Button from "@/components/Button.vue"
import ConfirmDialog from "@/components/ConfirmDialog.vue"
import IconWrapper from "@/components/IconWrapper.vue"
import Message from "@/components/Message.vue"
import { copyToClipboard } from "@/utils/domUtils"
import { reportOperation } from "@/utils/operationLog"
import CategoryManageModal from "./components/CategoryManageModal.vue"
import PromptFormModal from "./components/PromptFormModal.vue"
import PromptsGrid from "./components/PromptsGrid.vue"
import { useCategoryManager } from "./composables/useCategoryManager"
import { usePrompts } from "./composables/usePrompts"
import {
  DEFAULT_CATEGORY_COLOR,
  PROMPTS_ALL_CATEGORY_ID,
} from "./types"
import { PromptsStorage } from "./types/storage"
import {
  MSG_DURATION,
  resolvePromptsI18n,
  withAlpha,
} from "./utils"

const props = defineProps<{
  i18n?: Record<string, string>
  plugin?: Plugin
  onClose?: () => void
}>()

/** 完整 i18n（含默认值兜底），替代散落的 `(props.i18n || {}).x!` */
const t = computed(() => resolvePromptsI18n(props.i18n))

// --- UI 状态 ---
const showModal = ref(true)
const showAddModal = ref(false)
const showCategoryManage = ref(false)
/** 正在编辑的提示词 id（null = 新增；完整表单数据由 PromptFormModal 自行加载） */
const editingId = ref<string | null>(null)
const searchQuery = ref("")
const selectedCategory = ref<string>(PROMPTS_ALL_CATEGORY_ID)
/** 待删除目标（确认框需要显示标题，故不只存 id） */
const deleteTarget = ref<{ id: string, title: string } | null>(null)
const deleting = ref(false)
/** 面板内反馈（toast 会被 10000 遮罩盖住，见 s3Backup/README.md 同类记录） */
const feedback = ref<PromptsFeedback | null>(null)
/** 反馈序号：作为 Message 的 key，让「同一文案连续触发」也重建并重置自动关闭计时 */
const feedbackKey = ref(0)

function notify(text: string, severity: PromptsFeedback["severity"]): void {
  feedbackKey.value += 1
  feedback.value = { text, severity }
}

// --- 数据层 ---
const storage = shallowRef<PromptsStorage | null>(null)
const promptsManager = usePrompts(storage, props.i18n)
const { prompts, loading, load: loadPrompts, remove: removePrompt } = promptsManager
const categoryManager = useCategoryManager(storage, props.i18n)
const { allCategories, load: loadCategories } = categoryManager

// --- 分类统计 ---
const categoryCounts = computed(() => {
  const counts: Record<string, number> = {}
  for (const p of prompts.value) {
    counts[p.category] = (counts[p.category] || 0) + 1
  }
  return counts
})

// --- 过滤计算 ---
// 缓存分类元数据，仅在分类列表变化时重建（含内置 default，保证旧数据正确着色）
const categoryMetaMap = computed(() => {
  const map = new Map<string, { name: string, color: string, bg: string }>()
  for (const cat of allCategories.value) {
    map.set(cat.id, {
      name: cat.name,
      color: cat.color,
      bg: withAlpha(cat.color, 0.125),
    })
  }
  return map
})

const filteredPrompts = computed<PromptDisplay[]>(() => {
  let result = prompts.value

  if (selectedCategory.value !== PROMPTS_ALL_CATEGORY_ID) {
    result = result.filter((p) => p.category === selectedCategory.value)
  }

  const query = searchQuery.value.toLowerCase().trim()
  if (query) {
    result = result.filter(
      (p) =>
        p.title?.toLowerCase().includes(query)
        || p.description?.toLowerCase().includes(query)
        || (p.contents || []).some(
          (c) => c.text?.toLowerCase().includes(query) || c.label?.toLowerCase().includes(query),
        ),
    )
  }

  const metaMap = categoryMetaMap.value
  const defaultMeta = {
    name: t.value.defaultCategory,
    color: DEFAULT_CATEGORY_COLOR,
    bg: withAlpha(DEFAULT_CATEGORY_COLOR, 0.125),
  }
  return result.map((prompt): PromptDisplay => {
    const cat = metaMap.get(prompt.category) || defaultMeta
    return {
      ...prompt,
      catName: cat.name,
      catColor: cat.color,
      catBgColor: cat.bg,
    }
  })
})

// --- 初始化（迁移已在 showPromptsModal 打开前显式完成，此处仅纯加载）---
let unmounted = false
onMounted(async () => {
  // 没有 plugin 时不建存储，但仍要走一次加载：composable 在 storage 为空时把 loading 落为 false，
  // 避免面板永久停在"加载中"（旧实现提前 return 会卡死加载态）。
  if (props.plugin) storage.value = new PromptsStorage(props.plugin)
  try {
    await Promise.all([loadPrompts(), loadCategories()])
  } catch (error) {
    console.error("初始化提示词库失败:", error)
    if (!unmounted) notify(t.value.loadFailed, "error")
  }
})
onUnmounted(() => {
  // 异步加载完成后若组件已销毁，不再写回状态/弹提示
  unmounted = true
})

// 所选分类被删除后回退"全部"（监听完整分类视图，内置分类恒定存在）
watch(allCategories, (cats) => {
  if (
    selectedCategory.value !== PROMPTS_ALL_CATEGORY_ID
    && !cats.some((c) => c.id === selectedCategory.value)
  ) {
    selectedCategory.value = PROMPTS_ALL_CATEGORY_ID
  }
})

// --- 提示词操作 ---
function closeAddModal(): void {
  showAddModal.value = false
  editingId.value = null
}

// --- 删除确认 ---
function requestDelete(prompt: PromptDisplay): void {
  deleteTarget.value = { id: prompt.id, title: prompt.title }
}

async function confirmDelete(): Promise<void> {
  const target = deleteTarget.value
  if (!target || deleting.value) return
  deleting.value = true
  try {
    // 仅在持久化成功后提示"已删除"，失败时保留弹窗供重试
    await removePrompt(target.id)
    deleteTarget.value = null
    notify(t.value.promptDeleted, "success")
  } catch {
    notify(t.value.saveFailed, "error")
  } finally {
    deleting.value = false
  }
}

// --- 工具函数 ---
async function copyContent(content: string, promptTitle?: string): Promise<void> {
  const startedAt = Date.now()
  const ok = await copyToClipboard(content)
  reportOperation({
    module: "prompts",
    action: "prompts.copy",
    title: t.value.logCopyPrompt,
    target: promptTitle || undefined,
  }, {
    outcome: ok ? "success" : "failed",
    durationMs: Date.now() - startedAt,
    error: ok ? undefined : t.value.copyFailed,
  })
  if (ok) {
    notify(t.value.copied, "success")
  } else {
    notify(t.value.copyFailed, "error")
  }
}

function closeModal(): void {
  showModal.value = false
  props.onClose?.()
}
</script>

<style lang="scss" scoped>
@use './styles/index.scss';
</style>
