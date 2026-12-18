/**
 * 思源数据历史的可选只读补读。
 *
 * 内置历史只能减轻“第一次修改没有旧基线”的缺失，不能代替插件自己抓到的版本：
 * 快照时间不保证紧邻最后一次编辑，且旧版内核可能只返回 .sy 树而非 Markdown。
 * 因此这里只接受内核明确返回的 Markdown，其他格式一律返回 null，交给界面说明不可用。
 */
import {
  getDocHistoryContent,
  getHistoryItems,
  searchHistory,
} from "@/api"

const MAX_HISTORY_PAGES = 2
const MAX_HISTORY_CANDIDATES = 6

export function extractMarkdownFromHistory(raw: unknown): string | null {
  if (typeof raw === "string") {
    const value = raw.trimStart()
    if (!value || value.startsWith("{") || value.startsWith("[")) return null
    return raw
  }
  if (!raw || typeof raw !== "object") return null
  const data = raw as Record<string, unknown>
  for (const key of ["content", "markdown", "md"]) {
    const value = data[key]
    if (typeof value !== "string") continue
    const trimmed = value.trimStart()
    // .sy / Protyle DOM JSON 不是正文 Markdown，不能拿去和当前 Markdown 硬比
    if (!trimmed || trimmed.startsWith("{") || trimmed.startsWith("[")) return null
    return value
  }
  return null
}

export interface HistoricalActivityText {
  text: string
  capturedAt: number
}

/** 找改动时间之前最近的、内核能够提供纯 Markdown 的文档历史版本 */
export async function readHistoricalActivityText(
  docId: string,
  beforeAt: number,
): Promise<HistoricalActivityText | null> {
  const beforeSec = Math.floor(beforeAt / 1000)
  if (!docId || beforeSec <= 0) return null
  try {
    const candidates: string[] = []
    let pageCount = 1
    for (let page = 1; page <= Math.min(pageCount, MAX_HISTORY_PAGES); page++) {
      const result = await searchHistory("update", 0, { query: docId, page })
      const stamps = result?.histories ?? []
      if (!stamps.length) break
      pageCount = result?.pageCount ?? 1
      for (const stamp of stamps) {
        const sec = Number.parseInt(stamp, 10)
        if (!Number.isFinite(sec)) continue
        if (sec > beforeSec + 1) continue
        candidates.push(stamp)
        if (candidates.length >= MAX_HISTORY_CANDIDATES) break
      }
      if (candidates.length >= MAX_HISTORY_CANDIDATES) break
    }
    for (const created of candidates) {
      const listed = await getHistoryItems(created, "update", 0, { query: docId })
      for (const item of listed?.items ?? []) {
        if (item.op === "delete") continue
        // path 必须来自内核该文档的历史条目，不接受调用方自造路径
        if (!item.path || !item.path.includes(docId)) continue
        const content = await getDocHistoryContent(item.path)
        const text = extractMarkdownFromHistory(content)
        if (text === null) continue
        const sec = Number.parseInt(created, 10)
        return { text, capturedAt: Number.isFinite(sec) ? sec * 1000 : beforeSec * 1000 }
      }
    }
  } catch (error) {
    console.warn("[statusBar] 读取思源历史版本失败，改为标记缺少旧版本:", error)
  }
  return null
}
