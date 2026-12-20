/**
 * 数据管理 - 纯工具函数
 */

/** 增长型槽位的体积告警阈值（150 KB） */
export const GROWTH_WARNING_BYTES = 150 * 1024

/** 字节数格式化 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B"
  if (bytes < 1024) return `${Math.round(bytes)} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

/** 时间戳格式化（本地时区，固定 `YYYY-MM-DD HH:mm`） */
export function formatTime(timestamp?: number): string {
  if (!timestamp) return "—"
  const date = new Date(timestamp)
  const pad = (n: number): string => String(n).padStart(2, "0")
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
    + ` ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** 是否命中「增长型且体积超过阈值」告警 */
export function isGrowthWarning(growth: boolean, bytes: number): boolean {
  return growth && bytes > GROWTH_WARNING_BYTES
}

/** 求和 */
export function sum(values: number[]): number {
  return values.reduce((total, value) => total + value, 0)
}

/** 填充 `{0}` / `{1}` 形式的占位符；模板缺失返回空串，缺失参数为空串 */
export function formatTemplate(template: string | undefined, ...args: (string | number)[]): string {
  return (template || "").replace(/\{(\d+)\}/g, (_match, index) => String(args[Number(index)] ?? ""))
}

/** 是否为「文件/目录不存在」错误（区别于权限不足等读取失败） */
export function isNotFoundError(error: unknown): boolean {
  return typeof error === "object" && error !== null
    && (error as { code?: unknown }).code === "ENOENT"
}

/** 错误码转文案：优先查 i18n.errors，查不到时原样返回错误码，空码返回空串 */
export function translateError(code: string | undefined, errors?: Record<string, string>): string {
  if (!code) return ""
  return errors?.[code] ?? code
}
