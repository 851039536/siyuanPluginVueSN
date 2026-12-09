// SQL 查询执行工具 + 日期格式化

import type { SqlRow } from "../types"
import { sqlOrThrow } from "@/api"
import { padZero } from "../utils"

/**
 * 执行 SQL 查询。
 * 查询失败（内核返回非 0 code）时抛出错误，调用方据此区分「空结果」与「查询失败」，
 * 避免整块统计被静默刷成 0（原先经 `sql()` 的 null 兜底退化为 `[]`）。
 */
export async function executeSql<T = SqlRow>(stmt: string): Promise<T[]> {
  try {
    return (await sqlOrThrow(stmt)) as T[]
  } catch (error) {
    console.error("SQL 查询异常:", error)
    throw error
  }
}

export function formatDateTime(date: Date): string {
  const year = date.getFullYear()
  const month = padZero(date.getMonth() + 1)
  const day = padZero(date.getDate())
  const hour = padZero(date.getHours())
  const minute = padZero(date.getMinutes())
  const second = padZero(date.getSeconds())
  return `${year}${month}${day}${hour}${minute}${second}`
}
