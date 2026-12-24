<!-- 技能学习 - 主面板（Dock 容器），Tab 切换 4 个子视图 -->
<template>
  <div class="skill-learning-panel">
    <!-- 顶部工具栏 -->
    <div class="skill-learning-panel__header">
      <div class="skill-learning-panel__tabs">
        <button
          v-for="tab in tabs"
          :key="tab.id"
          class="skill-learning-panel__tab"
          :class="{ 'skill-learning-panel__tab--active': viewMode === tab.id }"
          @click="viewMode = tab.id"
        >
          {{ tab.label }}
        </button>
      </div>
      <div class="skill-learning-panel__actions">
        <button
          class="skill-learning-panel__btn"
          :title="fullI18n.addCard"
          @click="openAddDialog"
        >
          +
        </button>
      </div>
    </div>

    <!-- 视图内容 -->
    <div class="skill-learning-panel__content">
      <KeepAlive>
        <SkillListView
          v-if="viewMode === 'list'"
          :cards="cards"
          :i18n="fullI18n"
          @select="handleSelectCard"
          @delete="handleDeleteCard"
        />
        <FlashcardView
          v-else-if="viewMode === 'flashcard'"
          :cards="cards"
          :i18n="fullI18n"
          @practice="handlePractice"
        />
        <ReviewView
          v-else-if="viewMode === 'review'"
          :cards="cards"
          :i18n="fullI18n"
          @rate="handleRate"
        />
        <StatsView
          v-else-if="viewMode === 'stats'"
          :cards="cards"
          :i18n="fullI18n"
        />
      </KeepAlive>
    </div>

    <!-- 底部统计 -->
    <div class="skill-learning-panel__footer">
      <span>{{ fullI18n.totalCards }}: {{ cards.length }}</span>
      <span>{{ fullI18n.practicedCards }}: {{ practicedCount }}</span>
    </div>

    <!-- 新建/编辑弹窗 -->
    <SkillDialog
      v-if="showDialog"
      :i18n="fullI18n"
      :plugin="plugin"
      :editCard="editingCard"
      @save="handleCreate"
      @update="handleUpdate"
      @close="closeDialog"
    />
  </div>
</template>

<script setup lang="ts">
import type { Plugin } from "siyuan"
import { showMessage } from "siyuan"
import type {
  CreateSkillDTO,
  ReviewData,
  ReviewRating,
  SkillCard,
  SkillI18n,
  ViewMode,
} from "./types"
import {
  computed,
  onMounted,
  ref,
} from "vue"
import FlashcardView from "./components/FlashcardView.vue"
import ReviewView from "./components/ReviewView.vue"
import SkillDialog from "./components/SkillDialog.vue"
import SkillListView from "./components/SkillListView.vue"
import StatsView from "./components/StatsView.vue"
import { useCardStats } from "./composables/useCardStats"
import { useI18n } from "./composables/useI18n"
import { useSkillStorage } from "./composables/useSkillStorage"
import { PRESET_CARDS } from "./data/presetData"
import { reportOperation } from "@/utils/operationLog"

const props = defineProps<{
  i18n: SkillI18n | undefined
  plugin: Plugin
}>()

const fullI18n = useI18n(props.i18n)
const {
  cards,
  loadCards,
  createCard,
  updateCard,
  deleteCard,
  incrementPracticeWithAccuracy,
  updateReviewAndPractice,
  storage,
} =
  useSkillStorage(props.plugin)

const { practicedCount } = useCardStats(cards)

const viewMode = ref<ViewMode>("list")
const showDialog = ref(false)
const editingCard = ref<SkillCard | null>(null)

const tabs = computed(() => [
  {
    id: "list" as ViewMode,
    label: fullI18n.value.listView,
  },
  {
    id: "flashcard" as ViewMode,
    label: fullI18n.value.flashcardView,
  },
  {
    id: "review" as ViewMode,
    label: fullI18n.value.reviewView,
  },
  {
    id: "stats" as ViewMode,
    label: fullI18n.value.statsView,
  },
])

onMounted(async () => {
  await loadCards()
  const presetLoaded = await storage.isPresetLoaded()
  if (!presetLoaded) {
    // 先标记再插入，防止标记保存失败导致后续重复插入
    await storage.markPresetLoaded()
    // 额外保护：如果已有卡片则不重复插入（如标记位异常但数据已存在）
    if (cards.value.length === 0) {
      await storage.bulkCreate(PRESET_CARDS)
      await loadCards()
      showMessage(fullI18n.value.presetDataLoaded, 2000, "info")
    }
  }
})

function openAddDialog() {
  editingCard.value = null
  showDialog.value = true
}

function handleSelectCard(card: SkillCard) {
  editingCard.value = card
  showDialog.value = true
}

function closeDialog() {
  showDialog.value = false
  editingCard.value = null
}

async function handleCreate(dto: CreateSkillDTO) {
  const card = await createCard(dto)
  reportOperation(
    {
      module: "skillLearning",
      action: "card.save",
      title: fullI18n.value.logSaveCard,
      facts: [{ label: fullI18n.value.logFactMode, value: fullI18n.value.logModeCreate }],
    },
    {
      outcome: card ? "success" : "failed",
      error: card ? undefined : fullI18n.value.logFailed,
    },
  )
  closeDialog()
}

async function handleUpdate(id: string, dto: CreateSkillDTO) {
  const ok = await updateCard(id, dto)
  reportOperation(
    {
      module: "skillLearning",
      action: "card.save",
      title: fullI18n.value.logSaveCard,
      facts: [{ label: fullI18n.value.logFactMode, value: fullI18n.value.logModeEdit }],
    },
    {
      outcome: ok ? "success" : "failed",
      error: ok ? undefined : fullI18n.value.logFailed,
    },
  )
  closeDialog()
}

async function handleDeleteCard(cardId: string) {
  if (!confirm(fullI18n.value.confirmDelete)) return
  const logSpec = {
    module: "skillLearning" as const,
    action: "card.delete",
    title: fullI18n.value.deleteCard,
  }
  let ok = false
  try {
    ok = await deleteCard(cardId)
  } catch (error) {
    reportOperation(logSpec, { outcome: "failed", error: fullI18n.value.logFailed })
    throw error
  }
  reportOperation(logSpec, {
    outcome: ok ? "success" : "failed",
    error: ok ? undefined : fullI18n.value.logFailed,
  })
  if (ok) {
    showMessage(fullI18n.value.deleteSuccess, 2000, "info")
  }
}

async function handlePractice(cardId: string, isCorrect: boolean) {
  const logSpec = {
    module: "skillLearning" as const,
    action: "practice.record",
    title: fullI18n.value.logPracticeRecord,
    facts: [
      {
        label: fullI18n.value.logFactAnswer,
        value: isCorrect ? fullI18n.value.correct : fullI18n.value.incorrect,
      },
    ],
  }
  let ok = false
  try {
    ok = await incrementPracticeWithAccuracy(cardId, isCorrect)
  } catch (error) {
    reportOperation(logSpec, { outcome: "failed", error: fullI18n.value.logFailed })
    throw error
  }
  reportOperation(logSpec, {
    outcome: ok ? "success" : "failed",
    error: ok ? undefined : fullI18n.value.logFailed,
  })
}

async function handleRate(cardId: string, rating: ReviewRating, data: ReviewData) {
  const isCorrect = rating === "remembered"
  const logSpec = {
    module: "skillLearning" as const,
    action: "review.rate",
    title: fullI18n.value.logReviewRate,
    facts: [{ label: fullI18n.value.logFactRating, value: fullI18n.value[rating] }],
  }
  let ok = false
  try {
    ok = await updateReviewAndPractice(cardId, data, isCorrect)
  } catch (error) {
    reportOperation(logSpec, { outcome: "failed", error: fullI18n.value.logFailed })
    throw error
  }
  reportOperation(logSpec, {
    outcome: ok ? "success" : "failed",
    error: ok ? undefined : fullI18n.value.logFailed,
  })
}
</script>

<style lang="scss" scoped>
@use "./styles/index.scss";
</style>
