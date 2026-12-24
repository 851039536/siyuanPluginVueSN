/**
 * 编辑操作 Composable
 * 封装 applyEdit/undoEdit/copyContent/clearContent 逻辑
 */
import { ref, computed, type Ref } from "vue"
import { showMessage } from "siyuan"
import type { TargetDoc } from "@/types/ai"
import * as api from "@/api"
import { copyToClipboard } from "@/utils/domUtils"
import {
  reportOperation,
  type OperationLogOutcome,
} from "@/utils/operationLog"
import {
  processContentByType,
  splitMarkdownBlocks,
  convertToSiyuanMarkdown,
  extractInsertedBlockIds,
  localize,
} from "../utils"

// ============ 类型 ============

interface EditHistory {
  docId: string
  docTitle: string
  originalContent: string
  timestamp: number
  isBlock?: boolean
  insertedBlockIds?: string[]
}

const MAX_EDIT_HISTORY = 20

export interface UseEditOperationsDeps {
  editTargetDoc: Ref<TargetDoc | null>
  originalContent: Ref<string>
  generatedContent: Ref<string>
  displayedContent: Ref<string>
  errorMessage: Ref<string>
  generationElapsed: Ref<string>
  /** 运行时文案（toast/错误提示）的国际化数据源 */
  i18n: Record<string, string>
}

// ============ Composable ============

export function useEditOperations(deps: UseEditOperationsDeps) {
  const {
    editTargetDoc,
    originalContent,
    generatedContent,
    displayedContent,
    errorMessage,
    generationElapsed,
    i18n,
  } = deps

  const isApplying = ref(false)
  const isUndoing = ref(false)
  const editHistoryStack = ref<EditHistory[]>([])

  const canUndoEdit = computed(() => editHistoryStack.value.length > 0)

  /** 清除内容显示 */
  const clearContent = () => {
    generatedContent.value = ""
    displayedContent.value = ""
    errorMessage.value = ""
    generationElapsed.value = ""
  }

  /** 清除目标文档（含编辑模式状态与内容显示） */
  const clearTargetDocument = () => {
    editTargetDoc.value = null
    originalContent.value = ""
    // editCustomInput is managed externally
    editHistoryStack.value = []
    clearContent()
  }

  /** 复制内容到剪贴板 */
  const copyContent = async () => {
    if (!generatedContent.value) return
    try {
      const siyuanContent = convertToSiyuanMarkdown(generatedContent.value)
      const ok = await copyToClipboard(siyuanContent)
      if (!ok) {
        throw new Error(localize(i18n, "copyClipboardFailed"))
      }
    } catch (error) {
      console.error("复制失败:", error)
      showMessage(localize(i18n, "copyFailed"), 2000, "error")
    }
  }

  /** 写入编辑历史（超过上限时丢弃最旧记录） */
  const pushHistory = (targetDoc: TargetDoc, insertedBlockIds: string[]): void => {
    editHistoryStack.value.push({
      docId: targetDoc.id,
      docTitle: targetDoc.title,
      originalContent: originalContent.value,
      timestamp: Date.now(),
      isBlock: targetDoc.isBlock,
      insertedBlockIds: insertedBlockIds.length > 0 ? insertedBlockIds : undefined,
    })
    if (editHistoryStack.value.length > MAX_EDIT_HISTORY) {
      editHistoryStack.value.shift()
    }
  }

  /**
   * 回滚块模式的部分应用：
   * 1. 逆序删除已插入的追加块（先删后者，避免父子块连带影响）
   * 2. 恢复原块内容
   * @returns 是否全部回滚成功（任一删除/恢复失败即视为回滚不完整）
   */
  const rollbackBlockEdit = async (
    docId: string,
    originalContent: string,
    insertedBlockIds: string[],
    firstBlockUpdated: boolean,
  ): Promise<boolean> => {
    let rolledBack = true
    for (const blockId of [...insertedBlockIds].reverse()) {
      try {
        await api.deleteBlock(blockId)
      } catch (error) {
        console.warn("回滚时删除追加块失败，可能需手动清理:", blockId, error)
        rolledBack = false
      }
    }

    if (firstBlockUpdated) {
      try {
        const result = await api.updateBlock("markdown", originalContent, docId)
        if (!result) {
          console.warn("回滚时恢复原块内容失败: updateBlock 返回为空")
          rolledBack = false
        }
      } catch (error) {
        console.warn("回滚时恢复原块内容失败:", error)
        rolledBack = false
      }
    }
    return rolledBack
  }

  /** 应用编辑 */
  const applyEdit = async () => {
    const targetDoc = editTargetDoc.value
    if (!targetDoc) return

    const startedAt = Date.now()
    /** 日志事实：只记目标类型与计数，不携带生成正文 */
    const logFacts = [{
      label: localize(i18n, "aiLogTargetKind"),
      value: targetDoc.isBlock ? localize(i18n, "blockTag") : localize(i18n, "aiLogDocument"),
    }]
    let outcome: OperationLogOutcome = "failed"
    let logError: string | undefined

    isApplying.value = true
    const insertedBlockIds: string[] = []
    /** 首个块是否已更新成功（决定回滚时是否需要恢复原内容） */
    let firstBlockUpdated = false
    /** 追加请求异常/未返回块 ID 时无法确认是否落库，回滚不能视为完整 */
    let insertionUncertain = false

    try {
      const siyuanContent = processContentByType(
        generatedContent.value,
        targetDoc.isBlock ?? false,
      )
      const docId = targetDoc.id

      if (targetDoc.isBlock) {
        const blocks = splitMarkdownBlocks(siyuanContent)
        if (blocks.length === 0) {
          throw new Error(localize(i18n, "applyEmptyContent"))
        }

        // 第一个块：更新原始块
        const result = await api.updateBlock("markdown", blocks[0], docId)
        if (!result) {
          throw new Error(localize(i18n, "applyUpdateEmptyResult"))
        }
        firstBlockUpdated = true

        // 剩余块：逐个追加
        if (blocks.length > 1) {
          let prevId = docId
          for (let i = 1; i < blocks.length; i++) {
            let insertResult: Awaited<ReturnType<typeof api.insertBlock>>
            try {
              insertResult = await api.insertBlock(
                "markdown", blocks[i], undefined, prevId,
              )
            } catch (error) {
              // 请求已发出但异常：无法确认是否落库
              insertionUncertain = true
              throw error
            }
            if (!insertResult || insertResult.length === 0) {
              insertionUncertain = true
              throw new Error(localize(i18n, "applyInsertEmptyResult"))
            }
            // insertBlock 返回 IResdoOperations[]（数组元素是 { doOperations } 对象），
            // 新块 ID 的解析口径与 Agent 写工具共用 extractInsertedBlockIds
            const newBlockId = extractInsertedBlockIds(
              insertResult as unknown as Parameters<typeof extractInsertedBlockIds>[0],
            )[0]
            if (!newBlockId) {
              insertionUncertain = true
              throw new Error(localize(i18n, "applyInsertNoBlockId"))
            }
            insertedBlockIds.push(newBlockId)
            prevId = newBlockId
          }
        }
      } else {
        const result = await api.updateBlock("markdown", siyuanContent, docId)
        if (!result) {
          throw new Error(localize(i18n, "applyUpdateEmptyResult"))
        }
      }

      // 保存编辑历史
      pushHistory(targetDoc, insertedBlockIds)

      originalContent.value = generatedContent.value
      targetDoc.content = generatedContent.value
      outcome = "success"
    } catch (error) {
      console.error("应用编辑失败:", error)

      // 块模式：更新/追加可能已部分生效，必须回滚，避免文档停留在半成品状态
      let rollbackSucceeded = true
      if (targetDoc.isBlock) {
        rollbackSucceeded = await rollbackBlockEdit(
          targetDoc.id,
          originalContent.value,
          insertedBlockIds,
          firstBlockUpdated,
        ) && !insertionUncertain
      }

      if (!rollbackSucceeded) {
        // 回滚不完整（含无法确认是否落库的追加）：保留历史快照，让用户仍可"撤回"恢复原文
        pushHistory(targetDoc, insertedBlockIds)
        showMessage(localize(i18n, "applyEditPartialRollback"), 5000, "error")
        outcome = "partial"
        logError = localize(i18n, "aiLogApplyRollbackIncomplete")
      } else {
        showMessage(
          localize(i18n, "applyEditFailed", { error: (error as Error).message }),
          3000,
          "error",
        )
        outcome = "failed"
        logError = localize(i18n, "aiLogApplyFailed")
      }
    } finally {
      isApplying.value = false
      reportOperation({
        module: "aiContentGenerator",
        action: "aiContentGenerator.apply",
        title: localize(i18n, "aiLogApply"),
        target: targetDoc.title || undefined,
      }, {
        outcome,
        durationMs: Date.now() - startedAt,
        ...(logError ? { error: logError } : {}),
        facts: [
          ...logFacts,
          // 回滚成功后追加块已删除，不把尝试数当作结果事实
          ...(targetDoc.isBlock && outcome !== "failed"
            ? [{ label: localize(i18n, "aiLogInsertedBlocks"), value: String(insertedBlockIds.length) }]
            : []),
        ],
      })
    }
  }

  /** 撤回编辑 */
  const undoEdit = async () => {
    if (editHistoryStack.value.length === 0) return

    const startedAt = Date.now()
    let outcome: OperationLogOutcome = "failed"
    let logError: string | undefined
    let historyDocTitle: string | undefined
    let hadAppendedBlocks = false
    /** 本次成功删除的追加块数 */
    let deletedBlocks = 0
    /** 追加块删除失败数（正文已恢复但残留旧追加块时记为部分完成） */
    let cleanupFailed = 0

    isUndoing.value = true
    try {
      const lastHistory = editHistoryStack.value.pop()!
      const historyDocId = lastHistory.docId
      historyDocTitle = lastHistory.docTitle
      hadAppendedBlocks = !!(lastHistory.isBlock && lastHistory.insertedBlockIds?.length)

      // 块模式下先删除追加的块
      if (hadAppendedBlocks) {
        for (const blockId of lastHistory.insertedBlockIds!) {
          try {
            await api.deleteBlock(blockId)
            deletedBlocks += 1
          } catch (e) {
            cleanupFailed += 1
            console.warn("删除追加块失败，可能已被手动删除:", blockId, e)
          }
        }
      }

      const result = await api.updateBlock(
        "markdown", lastHistory.originalContent, historyDocId,
      )
      if (!result) {
        throw new Error("updateBlock API 返回为空，恢复可能未生效")
      }

      showMessage(
        localize(i18n, "undoEditSuccess", { title: lastHistory.docTitle }),
        2000,
        "info",
      )

      if (editTargetDoc.value && editTargetDoc.value.id === lastHistory.docId) {
        generatedContent.value = lastHistory.originalContent
        displayedContent.value = lastHistory.originalContent
        originalContent.value = lastHistory.originalContent
        editTargetDoc.value.content = lastHistory.originalContent
      }
      outcome = cleanupFailed > 0 ? "partial" : "success"
      if (cleanupFailed > 0) logError = localize(i18n, "aiLogUndoIncomplete")
    } catch (error) {
      console.error("撤回编辑失败:", error)
      // 已删除的追加块无法自动恢复，此时整体只能是部分完成
      outcome = deletedBlocks > 0 ? "partial" : "failed"
      logError = localize(i18n, "aiLogUndoFailed")
    } finally {
      isUndoing.value = false
      if (historyDocTitle !== undefined) {
        reportOperation({
          module: "aiContentGenerator",
          action: "aiContentGenerator.undoEdit",
          title: localize(i18n, "aiLogUndoEdit"),
          target: historyDocTitle || undefined,
        }, {
          outcome,
          durationMs: Date.now() - startedAt,
          ...(logError ? { error: logError } : {}),
          facts: hadAppendedBlocks
            ? [{ label: localize(i18n, "aiLogRemovedBlocks"), value: String(deletedBlocks) }]
            : [],
        })
      }
    }
  }

  return {
    isApplying, isUndoing,
    canUndoEdit,
    clearContent, clearTargetDocument,
    copyContent, applyEdit, undoEdit,
  }
}
