<!-- 单词阅读功能 - 主面板组件 -->
<template>
  <div class="flashcard-reading-panel">
    <PanelHeader
      :i18n="i18n"
      :plugin="plugin"
      :floating="isFloating"
      @addCard="openCreateDialog"
      @refresh="reload"
      @openWindow="openInWindow"
    />

    <CategoryFilter
      v-model:selectedCategory="selectedCategory"
      v-model:searchQuery="searchQuery"
      :i18n="i18n"
      :categoryOptions="categoryOptions"
      :totalCards="cards.length"
      :filteredCount="filteredCards.length"
    />

    <div
      v-if="cards.length > 0"
      class="card-container"
    >
      <CardList
        v-if="viewMode === 'list'"
        :cards="paginatedCards"
        :i18n="i18n"
        @toggleTypingHidden="toggleTypingHidden"
        @play="playWord"
        @copyTitle="onCopyTitle"
        @copyContent="onCopyContent"
        @edit="editCard"
        @delete="requestDelete"
      />

      <StatisticsView
        v-else-if="viewMode === 'statistics'"
        :statistics="statisticsData"
        :i18n="i18n"
      />

      <!-- 打字练习视图（过滤已标记单词后为空时显示空态） -->
      <TypingPractice
        v-else-if="viewMode === 'typing' && typingCards.length > 0"
        :currentCard="typingQueue.currentCard.value"
        :currentIndex="typingQueue.currentIndex.value"
        :totalCards="typingQueue.queue.value.length"
        :caseInsensitive="caseInsensitive"
        :instantReset="instantReset"
        :coverMode="coverMode"
        :timerEnabled="timerEnabled"
        :hideMarked="hideMarked"
        :sessionSize="sessionSize"
        :sessionTotal="sessionTotal"
        :sessionCorrect="sessionCorrect"
        :roundComplete="roundComplete"
        :i18n="i18n"
        @play="playWord"
        @previous="() => navigateAndPlay('previous')"
        @next="() => navigateAndPlay('next')"
        @random="() => navigateAndPlay('random')"
        @skip="() => navigateAndPlay('next')"
        @correct="onTypingCorrect"
        @wrong="() => sessionTotal++"
        @restartRound="restartRound"
        @toggleHidden="toggleTypingHidden"
        @update:caseInsensitive="caseInsensitive = $event"
        @update:instantReset="instantReset = $event"
        @update:coverMode="coverMode = $event"
        @update:timerEnabled="onTimerToggle"
        @update:hideMarked="onHideMarkedToggle"
        @update:sessionSize="onSessionSizeChange"
      />

      <!-- 空态：筛选后无卡片可练习（文案："暂无卡片"） -->
      <FlashcardEmpty
        v-else-if="viewMode === 'typing'"
        icon="file"
        :message="t.noCards"
      />

      <div
        v-if="viewMode === 'list' && filteredCards.length > CARD_CONFIG.PAGE_SIZE"
        class="pagination"
      >
        <Paginator
          v-model:page="currentPage"
          :rows="CARD_CONFIG.PAGE_SIZE"
          :total="filteredCards.length"
          :show-page-links="false"
          :labels="paginationLabels"
          size="xsmall"
        />
      </div>
    </div>

    <!-- 空态：无任何卡片（文案："暂无卡片" + "添加卡片"按钮） -->
    <FlashcardEmpty
      v-else
      icon="file"
      :message="t.noCards"
      :action-label="t.addCard"
      @action="openCreateDialog"
    />

    <!-- 底部视图切换栏（文案："列表" / "统计" / "边学边写"） -->
    <div
      v-if="cards.length > 0"
      class="view-mode-toggle"
    >
      <Button
        v-for="mode in viewModes"
        :key="mode.value"
        :variant="viewMode === mode.value ? 'primary' : 'secondary'"
        size="xsmall"
        @click="selectViewMode(mode.value)"
      >
        {{ mode.label }}
      </Button>
    </div>

    <!-- 卡片创建/编辑弹窗（自包含：内部持有表单状态并直接调 storage） -->
    <CardDialog
      :visible="showCreateDialog"
      :editingCard="editingCard"
      :i18n="i18n"
      :plugin="plugin"
      @close="closeDialog"
      @saved="onCardSaved"
    />

    <Teleport to="body">
      <ConfirmDialog
        v-model:visible="deleteConfirmVisible"
        :header="t.deleteCard"
        :message="t.confirmDelete"
        :accept-label="t.deleteCard"
        :reject-label="t.cancel"
        accept-severity="danger"
        @confirm="confirmDelete"
      />
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import type { Plugin } from "siyuan"
import type {
  Flashcard,
  I18n,
  ViewMode,
} from "./types"
import { showMessage, getFrontend } from "siyuan"
import {
  computed,
  onMounted,
  ref,
  watch,
} from "vue"
import Button from "@/components/Button.vue"
import ConfirmDialog from "@/components/ConfirmDialog.vue"
import Paginator from "@/components/Paginator.vue"
import { emitCustomEvent } from "@/utils/eventBus"
import { reportOperation, runLoggedOperation } from "@/utils/operationLog"
import CardDialog from "./components/CardDialog.vue"
import CardList from "./components/CardList.vue"
import CategoryFilter from "./components/CategoryFilter.vue"
import FlashcardEmpty from "./components/FlashcardEmpty.vue"
import PanelHeader from "./components/PanelHeader.vue"
import StatisticsView from "./components/StatisticsView.vue"
import TypingPractice from "./components/TypingPractice.vue"
import { useFlashcardOperations } from "./composables/useFlashcardOperations"
import { useFlashcardStorage } from "./composables/useFlashcardStorage"
import { useI18n } from "./composables/useI18n"
import { usePlayWord } from "./composables/usePlayWord"
import { useTypingQueue } from "./composables/useTypingQueue"
import { CARD_CONFIG } from "./types"
import {
  buildCategoryOptions,
  computeStatistics,
  copyAndNotify,
  filterCards,
  syncIncrementPractice,
} from "./utils"

interface Props {
  i18n: I18n
  plugin: Plugin
  /** 承载形态：dock = 主窗口 Dock 面板（默认）/ tab = 独立窗口页签 */
  mode?: "dock" | "tab"
}

const props = withDefaults(defineProps<Props>(), {
  mode: "dock",
})

const t = useI18n(props.i18n)

// 独立浮动窗口识别：desktop = 主窗口 / desktop-window = 浮动窗口（隐藏重复标题与打开按钮）
const isFloating = computed(() => getFrontend() === "desktop-window")

/** 在独立浮动窗口打开单词阅读（经 FlashcardReading 挂载的 FlashcardTabManager 调度） */
const openInWindow = () => {
  void (props.plugin as any).__flashcardReading?.openFloating()
}

const {
  storage,
  cards,
  categories,
  loadCards,
} = useFlashcardStorage(props.plugin)
const { playWord } = usePlayWord(storage, cards, t)

const reload = async () => {
  try {
    await loadCards()
  } catch {
    showMessage(t.value.loadFailed, 3000, "error")
  }
}

const {
  showCreateDialog,
  editingCard,
  openCreateDialog,
  closeDialog,
  editCard,
  deleteCard,
} = useFlashcardOperations(storage, t)

// 保存成功：关闭弹窗，共享状态由 flashcardDataChanged 广播统一刷新
const onCardSaved = () => {
  closeDialog()
}

const selectedCategory = ref<string>("all")
const searchQuery = ref<string>("")
const viewMode = ref<ViewMode>("list")
const caseInsensitive = ref(false)
const instantReset = ref(false)
const coverMode = ref(false)
const timerEnabled = ref(true)
const hideMarked = ref(false)
const sessionSize = ref(10)
const sessionTotal = ref(0)
const sessionCorrect = ref(0)
const currentPage = ref(1)

const categoryOptions = computed(() =>
  buildCategoryOptions(categories.value, t.value.allCategories),
)

const viewModes = computed<Array<{ value: ViewMode, label: string }>>(() => [
  {
    value: "list",
    label: t.value.listView,
  },
  {
    value: "statistics",
    label: t.value.statisticsView,
  },
  {
    value: "typing",
    label: t.value.typingView,
  },
])

const roundComplete = computed(
  () => sessionTotal.value > 0 && sessionTotal.value >= sessionSize.value,
)

const filteredCards = computed(() =>
  filterCards(cards.value, selectedCategory.value, searchQuery.value),
)

// 边学边写专用列表：总开关开启时剔除已标记（typingHidden）的单词，列表/统计视图不受影响
const typingCards = computed(() => {
  if (!hideMarked.value) return filteredCards.value
  return filteredCards.value.filter((card) => !card.typingHidden)
})

const typingQueue = useTypingQueue(typingCards)

/** 分页导航文案：沿用既有 i18n 键（避免迁移后产生孤儿键） */
const paginationLabels = computed(() => ({
  prev: t.value.previous,
  next: t.value.next,
}))

const paginatedCards = computed(() => {
  const start = (currentPage.value - 1) * CARD_CONFIG.PAGE_SIZE
  const end = start + CARD_CONFIG.PAGE_SIZE
  return filteredCards.value.slice(start, end)
})

const statisticsData = computed(() => computeStatistics(cards.value))

const resetTypingQueue = () => {
  typingQueue.rebuild()
  typingQueue.currentIndex.value = 0
}

const selectViewMode = (mode: ViewMode) => {
  viewMode.value = mode
  if (mode === "typing") resetTypingQueue()
}

const navigateAndPlay = (action: "previous" | "next" | "random") => {
  typingQueue[action]()
  playWord(typingQueue.currentCard.value)
}

const handleCopy = async (text: string, message: string) => {
  await copyAndNotify(text, message, t.value.copyFailed)
}

const onCopyTitle = (card: Flashcard) => {
  void handleCopy(card.title, t.value.copiedTitle)
}

const onCopyContent = (card: Flashcard) => {
  void handleCopy(card.content, t.value.copiedContent)
}

const onTypingCorrect = async (card: Flashcard | null) => {
  if (!card) return
  sessionTotal.value++
  sessionCorrect.value++
  try {
    await runLoggedOperation(
      {
        module: "flashcardReading",
        action: "practice.record",
        title: t.value.logPracticeRecord,
        facts: [{ label: t.value.logFactSource, value: t.value.logSourceTyping }],
      },
      () => syncIncrementPractice(storage, cards, card.id),
    )
  } catch {
    // 静默处理
  }
}

const restartRound = () => {
  sessionTotal.value = 0
  sessionCorrect.value = 0
  resetTypingQueue()
}

const onTimerToggle = (val: boolean) => {
  timerEnabled.value = val
  saveTypingSettings()
}

const onHideMarkedToggle = (val: boolean) => {
  hideMarked.value = val
  saveTypingSettings()
  resetTypingQueue()
}

const toggleTypingHidden = async (card: Flashcard) => {
  const next = !card.typingHidden
  const logSpec = {
    module: "flashcardReading" as const,
    action: "mark.update",
    title: t.value.logMarkChange,
    facts: [{ label: t.value.logFactMark, value: next ? t.value.logMarkHidden : t.value.logMarkShown }],
  }
  try {
    let ok = false
    try {
      ok = await storage.updateCard(card.id, { typingHidden: next })
    } catch (error) {
      reportOperation(logSpec, { outcome: "failed", error: t.value.saveFailed })
      throw error
    }
    reportOperation(logSpec, {
      outcome: ok ? "success" : "failed",
      error: ok ? undefined : t.value.saveFailed,
    })
    // 广播数据变更，保证 Dock/弹窗多入口同步
    emitCustomEvent("flashcardDataChanged")
    if (viewMode.value === "typing" && hideMarked.value && next) {
      typingQueue.remove(card.id)
    } else {
      // 词留在队列时（非练习视图 / 总开关关闭），同步队列内旧对象的标记字段以即时刷新图标
      const queued = typingQueue.queue.value.find((c) => c.id === card.id)
      if (queued) queued.typingHidden = next
    }
  } catch {
    showMessage(t.value.saveFailed, 3000, "error")
  }
}

const onSessionSizeChange = (val: number) => {
  sessionSize.value = val
  saveTypingSettings()
}

const saveTypingSettings = () => {
  void storage.saveTypingSettings({
    sessionSize: sessionSize.value,
    timerEnabled: timerEnabled.value,
    hideMarked: hideMarked.value,
  }).then((ok) => {
    if (!ok) showMessage(t.value.saveFailed, 3000, "error")
  })
}

const deleteTarget = ref<Flashcard | null>(null)
const deleteConfirmVisible = computed({
  get: () => deleteTarget.value !== null,
  set: (visible: boolean) => {
    if (!visible) deleteTarget.value = null
  },
})

const requestDelete = (card: Flashcard) => {
  deleteTarget.value = card
}

const confirmDelete = async () => {
  const card = deleteTarget.value
  deleteTarget.value = null
  if (card) await deleteCard(card)
}

// 初始化时加载持久化设置
onMounted(async () => {
  const settings = await storage.getTypingSettings()
  timerEnabled.value = settings.timerEnabled
  sessionSize.value = settings.sessionSize
  hideMarked.value = settings.hideMarked
})

watch([searchQuery, selectedCategory], () => {
  currentPage.value = 1
  resetTypingQueue()
})
</script>

<style scoped lang="scss">
@use './styles/index.scss';
</style>
