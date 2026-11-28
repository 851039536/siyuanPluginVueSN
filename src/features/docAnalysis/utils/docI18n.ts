/**
 * 文档分析功能 - i18n 文案解析
 *
 * 统一「取文案」出口，保证漏配键时**不会把键名显示给用户**：
 * 缺失键返回空串，并在控制台按「每个键只告警一次」输出，便于开发期定位漏配。
 */
import type { DocI18n } from "../types/index"

/** 已告警过的键（避免每次渲染重复刷屏） */
const warnedKeys = new Set<string>()

/**
 * 解析 i18n 文案
 * @param i18n docAnalysis 分片 i18n
 * @param key 文案键（动态键也允许传入）
 * @returns 文案；缺失时返回空串（不回退键名）
 */
export function resolveI18n(i18n: DocI18n, key: string): string {
  // 动态键超出静态联合类型：运行时按普通字典取值，缺失走下面的空串分支
  const text = (i18n as Record<string, string> | undefined)?.[key]
  if (text) return text
  if (!warnedKeys.has(key)) {
    warnedKeys.add(key)
    console.warn(`[文档分析] i18n 缺少键: ${key}`)
  }
  return ""
}

/**
 * 解析并填充 `{name}` 占位符
 * @param values 占位符键值（如 `{ count: 12 }` 对应 `"{count}"`）
 */
export function formatI18n(i18n: DocI18n, key: string, values: Record<string, string | number>): string {
  return Object.entries(values).reduce(
    (text, [name, value]) => text.split(`{${name}}`).join(String(value)),
    resolveI18n(i18n, key),
  )
}
