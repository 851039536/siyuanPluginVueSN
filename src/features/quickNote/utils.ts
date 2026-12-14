/**
 * 速记功能 — 共享工具函数
 * 提供条目 ID 生成、持久化失败提示守卫、AI 润色流式回填与提交快捷键处理，供多个 composable / 组件复用
 */
import type { QuickNoteI18n } from "./types"
import type { PolishFn } from "./composables/useAiPolish"
import { pushMsg } from "@/api"
import { PolishError } from "./composables/useAiPolish"
import { isSubmitShortcut } from "./pureUtils"

/** 生成条目唯一 ID（时间戳 + 随机串） */
export function generateId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

/**
 * 持久化失败统一提示守卫
 * 包裹一次「会写盘」的变更：失败时 console.error + 顶部消息提示。
 * 视图层的 CRUD 调用无需 await —— 写盘顺序由 QuickNoteStorage 的串行锁保证
 * @param i18n 功能文案（saveFailed 提示键）
 */
export function createPersistGuard(i18n: QuickNoteI18n): (task: () => Promise<void>) => void {
  return (task) => {
    task().catch((err) => {
      console.error("[quickNote] 保存失败:", err)
      pushMsg(i18n.saveFailed, 5000, "error")
    })
  }
}

/**
 * AI 润色流式回填辅助：缓存原稿 → 清空目标 → 流式回填 → 空结果/异常时恢复原稿并提示
 * 新增表单与编辑态共用，消除两处视图的 try-catch 重复代码
 * @param polish 润色函数（useAiPolish().polish）
 * @param target 目标文本 ref（传入 ref 对象，经其 value 读写）
 * @param original 润色前的原稿文本
 * @param i18n 功能文案（NO_API_KEY / 调用失败的提示键）
 */
export async function polishText(
  polish: PolishFn,
  target: { value: string },
  original: string,
  i18n: QuickNoteI18n,
): Promise<void> {
  try {
    target.value = ""
    const result = await polish(original, (chunk) => {
      target.value += chunk
    })
    // AI 返回空文本视为失败，恢复原稿
    if (!result.trim()) {
      target.value = original
    }
  } catch (err) {
    console.error("[quickNote] AI 润色失败:", err)
    target.value = original
    if (err instanceof PolishError && err.code === "NO_API_KEY") {
      pushMsg(i18n.polishNoApiKey, 5000, "info")
    } else {
      pushMsg(i18n.polishFailed, 5000, "error")
    }
  }
}

/**
 * 创建 AI 润色点击处理器：并发锁 + 空文本守卫 + 失败恢复原稿
 * 三个使用点（待办表单 / 灵感表单 / 灵感编辑态）共用，避免逐处复制守卫代码
 */
export function createPolishHandler(
  polish: PolishFn,
  isPolishing: () => boolean,
  target: { value: string },
  i18n: QuickNoteI18n,
): () => Promise<void> {
  return async () => {
    if (isPolishing() || !target.value.trim()) return
    await polishText(polish, target, target.value, i18n)
  }
}

/**
 * 提交快捷键（Ctrl+Enter / ⌘+Enter）统一处理：命中则阻止默认换行并执行提交
 * @returns 是否命中并已执行
 */
export function handleSubmitShortcut(
  event: KeyboardEvent,
  submit: () => void,
): boolean {
  if (!isSubmitShortcut(event)) return false
  event.preventDefault()
  submit()
  return true
}
