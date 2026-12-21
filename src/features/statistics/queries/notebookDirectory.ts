// 当前可用笔记本目录：统计查询共享的过滤、缓存与稳定配色

import { lsNotebooks } from "@/api"
import { NOTEBOOK_COLORS } from "../types/constants"
import { filterActiveNotebooks } from "../utils"

export interface OpenNotebooks {
  notebooks: Notebook[]
  idList: string
  idToName: Map<string, string>
  /** 按笔记本在其列表中的下标分配，避免排行变化导致颜色跳动 */
  colorById: Map<string, string>
}

/** Module-level cache (Promise + 10s TTL)：缓存 Promise 本身，并发调用共享同一次 lsNotebooks 请求 */
let _cache: { data: Promise<OpenNotebooks>, ts: number } | null = null
const CACHE_TTL = 10_000

export function getOpenNotebooks(): Promise<OpenNotebooks> {
  const now = Date.now()
  if (_cache && now - _cache.ts < CACHE_TTL) return _cache.data

  const dataPromise = (async (): Promise<OpenNotebooks> => {
    const data = await lsNotebooks()
    const notebooks = filterActiveNotebooks(data?.notebooks ?? [])
    const idList = notebooks
      .map((nb) => `'${nb.id.replace(/'/g, "''")}'`)
      .join(",")
    const idToName = new Map<string, string>()
    const colorById = new Map<string, string>()
    notebooks.forEach((nb, index) => {
      idToName.set(nb.id, nb.name)
      colorById.set(nb.id, NOTEBOOK_COLORS[index % NOTEBOOK_COLORS.length])
    })
    return {
      notebooks,
      idList,
      idToName,
      colorById,
    }
  })()
  // 失败不缓存：清除后下一次调用重新发起请求，避免 10 秒内持续拿到 rejected Promise
  dataPromise.catch(() => {
    if (_cache?.data === dataPromise) {
      _cache = null
    }
  })
  _cache = {
    data: dataPromise,
    ts: now,
  }
  return dataPromise
}
