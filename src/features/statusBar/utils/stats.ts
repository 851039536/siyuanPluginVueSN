/**
 * 状态栏文档统计 SQL 构造（纯函数，方便单测）。
 *
 * 「今日/昨日修改」必须排除当天新建的文档：新建文档的 created 与 updated 相同，
 * 不排除会把同一篇文档同时算进「新增」和「修改」，与 statistics 模块口径不一致。
 */

/**
 * 构造 blocks.created/updated 的日期边界串（`YYYYMMDDHHmmss` 形式）。
 * 用于范围谓词（`created >= 'X000000' AND created <= 'X235959'`），
 * 相较 `substr(created,1,8) = 'YYYYMMDD'` 可命中索引。
 */
export function toDateBound(date: Date, timeSuffix: string): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, "0")
  const d = String(date.getDate()).padStart(2, "0")
  return `${y}${m}${d}${timeSuffix}`
}

/** 构造状态栏一次统计查询：文档数/字数 + 今日/昨日新增与修改（修改排除当天新建） */
export function buildStatusBarStatisticsSql(now: Date = new Date()): string {
  const todayStr = toDateBound(now, "000000")
  const todayEnd = toDateBound(now, "235959")
  const yesterday = new Date(now)
  yesterday.setDate(yesterday.getDate() - 1)
  const yesterdayStr = toDateBound(yesterday, "000000")
  const yesterdayEnd = toDateBound(yesterday, "235959")

  return `
    SELECT
      (SELECT COUNT(DISTINCT root_id) FROM blocks WHERE type='d') as totalNotes,
      (SELECT SUM(length) FROM blocks WHERE type = 'p' AND length > 0) as totalWords,
      (SELECT COUNT(DISTINCT root_id) FROM blocks WHERE type='d' AND created >= '${todayStr}' AND created <= '${todayEnd}') as todayCreated,
      (SELECT COUNT(DISTINCT root_id) FROM blocks WHERE type='d' AND updated >= '${todayStr}' AND updated <= '${todayEnd}' AND created < '${todayStr}') as todayModified,
      (SELECT COUNT(DISTINCT root_id) FROM blocks WHERE type='d' AND created >= '${yesterdayStr}' AND created <= '${yesterdayEnd}') as yesterdayCreated,
      (SELECT COUNT(DISTINCT root_id) FROM blocks WHERE type='d' AND updated >= '${yesterdayStr}' AND updated <= '${yesterdayEnd}' AND created < '${yesterdayStr}') as yesterdayModified
  `
}
