/**
 * 单词阅读功能 - 卡片列表侧操作 composable（弹窗开关 + 删除；表单 CRUD 已内聚到 CardDialog）
 */
import type { ComputedRef } from "vue"
import type {
  Flashcard,
  I18n,
} from "../types"
import type { FlashcardStorage } from "../types/storage"
import { showMessage } from "siyuan"
import { ref } from "vue"
import { emitCustomEvent } from "@/utils/eventBus"
import { reportOperation } from "@/utils/operationLog"

export function useFlashcardOperations(
  storage: FlashcardStorage,
  t: ComputedRef<Required<I18n>>,
) {
  const showCreateDialog = ref(false)
  const editingCard = ref<Flashcard | null>(null)

  const openCreateDialog = () => {
    editingCard.value = null
    showCreateDialog.value = true
  }

  const closeDialog = () => {
    showCreateDialog.value = false
    editingCard.value = null
  }

  const editCard = (card: Flashcard) => {
    editingCard.value = card
    showCreateDialog.value = true
  }

  const deleteCard = async (card: Flashcard) => {
    const logSpec = {
      module: "flashcardReading" as const,
      action: "card.delete",
      title: t.value.deleteCard,
    }
    try {
      // 存储返回 false 表示未命中该卡片：结果按失败记，后续提示与广播保持原逻辑
      const ok = await storage.deleteCard(card.id)
      reportOperation(logSpec, {
        outcome: ok ? "success" : "failed",
        error: ok ? undefined : t.value.deleteFailed,
      })
      showMessage(t.value.deleteSuccess, 2000, "info")
      // 广播数据变更，保证 Dock/弹窗多入口同步
      emitCustomEvent("flashcardDataChanged")
    } catch (error: unknown) {
      reportOperation(logSpec, { outcome: "failed", error: t.value.deleteFailed })
      console.error("Failed to delete flashcard:", error)
      showMessage(t.value.deleteFailed, 3000, "error")
    }
  }

  return {
    showCreateDialog,
    editingCard,
    openCreateDialog,
    closeDialog,
    editCard,
    deleteCard,
  }
}
