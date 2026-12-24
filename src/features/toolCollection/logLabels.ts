/**
 * 工具合集 - 操作日志文案解析
 *
 * 工具合集内嵌工具的日志动作/事实标签统一放在 toolCollection.json 的
 * `toolCollectionLog` 段（内嵌工具各自的分片不在本任务 write scope 内）。
 * 运行时优先取已合并的 plugin.i18n（支持双语），合并产物尚未重建时回退到中文分片。
 */
import zhCN from "@/i18n/zh_CN/toolCollection.json"

export type ToolLogI18n = typeof zhCN.toolCollectionLog

const FALLBACK: ToolLogI18n = zhCN.toolCollectionLog

export function resolveToolLogI18n(i18n?: Record<string, any> | null): ToolLogI18n {
  const override = (i18n as { toolCollectionLog?: Partial<ToolLogI18n> } | null | undefined)?.toolCollectionLog
  return override ? { ...FALLBACK, ...override } : FALLBACK
}
