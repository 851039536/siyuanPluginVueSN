/**
 * 快捷键工具 - 操作日志文案解析
 *
 * 日志文案补充在同名 i18n 分片 shortcuts.json 中；运行时优先取已合并的 plugin.i18n（支持双语），
 * 合并产物尚未重建时回退到中文分片，保证新键在构建前也可用。
 */
import zhCN from "@/i18n/zh_CN/shortcuts.json"

const SHORTCUT_LOG_KEYS = [
  "scLogUse",
  "scLogSave",
  "scLogDelete",
  "scLogImport",
  "scLogExport",
  "scLogReset",
  "scLogFailed",
  "scLogFactMode",
  "scLogFactKind",
  "scLogFactCount",
  "scLogFactAdded",
  "scLogFactUpdated",
  "scLogFactIgnored",
  "scLogModeAdd",
  "scLogModeEdit",
  "scLogKindKeys",
  "scLogKindCode",
] as const

export type ShortcutLogKey = (typeof SHORTCUT_LOG_KEYS)[number]
export type ShortcutLogI18n = Record<ShortcutLogKey, string>

const FALLBACK = zhCN as unknown as ShortcutLogI18n

export function resolveShortcutLogI18n(i18n?: Record<string, string> | null): ShortcutLogI18n {
  const result = { ...FALLBACK }
  for (const key of SHORTCUT_LOG_KEYS) {
    const value = i18n?.[key]
    if (typeof value === "string" && value) result[key] = value
  }
  return result
}
