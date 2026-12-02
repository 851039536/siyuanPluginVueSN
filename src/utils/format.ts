/**
 * 通用格式化工具函数
 */

/**
 * 格式化文件大小为可读字符串
 *
 * 由仓库清理面板的 `formatBytes`（1 位小数）与这里的 `formatFileSize`（2 位小数）合并而来：
 * 两处边界处理不同（旧实现对 0/负数会算出 "NaN undefined"），统一取健壮写法。
 *
 * @param bytes 文件大小（字节）；非有限值或负数返回 "—"
 * @param digits 小数位（默认 2，与既有 `formatFileSize` 调用点输出一致；仓库清理侧传 1）
 * @returns 格式化后的字符串，如 "1.23 MB"
 */
export function formatBytes(bytes: number, digits = 2): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "—"
  if (bytes === 0) return "0 B"
  if (bytes < 1024) {
    // 合并前两版在 <1KB 时输出不同：通用版保留两位（"512.00 B"），清理面板直出整数（"512 B"）。
    // 保持各自原样，避免这次合并顺带改变任何一处显示。
    return digits === 2 ? `${bytes.toFixed(2)} B` : `${bytes} B`
  }
  const units = ["B", "KB", "MB", "GB", "TB"]
  let v = bytes
  let i = 0
  // 逐级折算而非 Math.log：后者在 1024 的整数幂上会因浮点误差少进一级（如 1GB 显示成 1024.00 MB）
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i++
  }
  return `${v.toFixed(digits)} ${units[i]}`
}

/**
 * 格式化文件大小为可读字符串（历史命名，等价于 `formatBytes(bytes)`）。
 *
 * 保留给本插件其它尚未迁移的 feature 调用，避免一次改名波及全仓；
 * 新代码（含 gitPush）请直接用 `formatBytes(bytes, digits)`。
 *
 * @param bytes 文件大小（字节）
 * @returns 格式化后的字符串，如 "1.23 MB"
 */
export function formatFileSize(bytes: number): string {
  return formatBytes(bytes)
}

/**
 * 格式化时间戳为可读的本地时间字符串
 * @param time ISO 字符串、时间戳或 Date 对象
 * @returns 格式化后的字符串，如 "2026-07-06 16:19:23"
 */
export function formatTime(time: string | number | Date): string {
  const d = new Date(time)
  if (isNaN(d.getTime())) { return String(time) }
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

/** 相对时间的单位阈值表（秒），从大到小匹配第一个满足的单位 */
const RELATIVE_TIME_UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ["year", 31536000],
  ["month", 2592000],
  ["day", 86400],
  ["hour", 3600],
  ["minute", 60],
]

/**
 * 格式化时间为相对时间字符串，跟随系统语言（Intl.RelativeTimeFormat）
 * @param time ISO 字符串、时间戳或 Date 对象
 * @returns 如 "1分钟前" / "5 minutes ago"；不足 1 分钟显示秒级；无效时间返回空串
 */
export function formatRelativeTime(time: string | number | Date): string {
  const d = new Date(time)
  if (isNaN(d.getTime())) { return "" }
  const diffSec = Math.round((d.getTime() - Date.now()) / 1000) // 过去为负值
  const rtf = new Intl.RelativeTimeFormat(navigator.language, { numeric: "auto" })
  const abs = Math.abs(diffSec)
  for (const [unit, sec] of RELATIVE_TIME_UNITS) {
    if (abs >= sec) { return rtf.format(Math.round(diffSec / sec), unit) }
  }
  return rtf.format(diffSec, "second")
}
