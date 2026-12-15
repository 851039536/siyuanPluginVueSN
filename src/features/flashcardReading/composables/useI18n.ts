/**
 * 统一的 I18n composable：提供带默认值的类型安全国际化文本
 * 键集合与默认文案以中文分片为唯一来源，避免与手写清单双维护
 */
import type {
  FlashcardI18nKey,
  I18n,
} from "../types"
import { computed } from "vue"
import zhCN from "@/i18n/zh_CN/flashcardReading.json"

/**
 * 所有国际化键的默认值
 */
export const DEFAULT_I18N: Required<I18n> = zhCN.flashcardReading

/**
 * 在组件中使用：const t = useI18n(props.i18n)
 * 然后在模板中用 {{ t.xxx }} 替代 {{ i18n.xxx || '默认值' }}
 */
export function useI18n(i18n?: I18n) {
  return computed<Required<I18n>>(() => {
    const source = i18n ?? {}
    const merged: Required<I18n> = { ...DEFAULT_I18N }
    for (const key of Object.keys(DEFAULT_I18N) as FlashcardI18nKey[]) {
      const value = source[key]
      if (value !== undefined) merged[key] = value
    }
    return merged
  })
}
