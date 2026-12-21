// 笔记本分布查询（文档数/字数/活跃度）

import type {
  DailyWordCount,
  NotebookActivityItem,
  NotebookActivityRow,
  NotebookDocCount,
  NotebookDocCountRow,
  NotebookWordRow,
  NotebookWordStat,
  ReportData,
} from "../types"
import {
  formatDate,
  formatYmd,
} from "../utils"
import {
  executeSql,
  formatDateTime,
} from "./executeSql"
import { getOpenNotebooks } from "./notebookDirectory"

export async function getNotebookDocStats(): Promise<NotebookDocCount[]> {
  try {
    const {
      notebooks,
      idList,
      idToName,
    } = await getOpenNotebooks()
    if (notebooks.length === 0) return []

    // 显式 LIMIT 绕开思源 SQL 默认 64 行截断；分组数不超过已打开笔记本数
    const rows = await executeSql<NotebookDocCountRow>(`
      SELECT box as notebook_id, COUNT(*) as doc_count
      FROM blocks
      WHERE type = 'd' AND box IN (${idList})
      GROUP BY box
      ORDER BY doc_count DESC
      LIMIT ${notebooks.length}
    `)

    const result: NotebookDocCount[] = []
    const seen = new Set<string>()

    if (rows && rows.length > 0) {
      for (const row of rows) {
        // box IN 已过滤为已知笔记本，兜底仅为防御（不可达）
        const name = idToName.get(row.notebook_id) || ""
        result.push({
          name,
          count: Number(row.doc_count || 0),
        })
        seen.add(row.notebook_id)
      }
    }

    for (const nb of notebooks) {
      if (!seen.has(nb.id)) {
        result.push({
          name: nb.name,
          count: 0,
        })
      }
    }

    // 补零项追加在末尾，需重新按文档数排序
    result.sort((a, b) => b.count - a.count)
    return result
  } catch (error) {
    console.error("获取笔记本文档统计失败:", error)
    return []
  }
}

export async function getNotebookWordStats(): Promise<NotebookWordStat[]> {
  try {
    const {
      notebooks,
      idList,
      idToName,
      colorById,
    } = await getOpenNotebooks()
    if (notebooks.length === 0) return []

    // 显式 LIMIT 绕开思源 SQL 默认 64 行截断；分组数不超过已打开笔记本数
    const rows = await executeSql<NotebookWordRow>(`
      SELECT box as notebook_id, SUM(length) as words
      FROM blocks
      WHERE type = 'p' AND length > 0 AND box IN (${idList})
      GROUP BY box
      ORDER BY words DESC
      LIMIT ${notebooks.length}
    `)

    const result: NotebookWordStat[] = []
    const seen = new Set<string>()
    let totalWordsAll = 0
    if (rows && rows.length > 0) {
      for (const row of rows) {
        const name = idToName.get(row.notebook_id) || ""
        const words = Number(row.words || 0)
        totalWordsAll += words
        result.push({
          name,
          words,
          percentage: 0,
          color: colorById.get(row.notebook_id) || "",
        })
        seen.add(row.notebook_id)
      }
    }

    for (const nb of notebooks) {
      if (!seen.has(nb.id)) {
        result.push({
          name: nb.name,
          words: 0,
          percentage: 0,
          color: colorById.get(nb.id) || "",
        })
      }
    }

    result.forEach((item) => {
      item.percentage = totalWordsAll > 0
        ? Math.round((item.words / totalWordsAll) * 1000) / 10
        : 0
    })

    return result
  } catch (error) {
    console.error("获取笔记本字数统计失败:", error)
    return []
  }
}

export async function getNotebookActivityTrend(days: number): Promise<NotebookActivityItem[]> {
  try {
    const {
      notebooks,
      idList,
      idToName,
      colorById,
    } = await getOpenNotebooks()
    if (notebooks.length === 0) return []

    const today = new Date()
    const startDate = new Date(today)
    startDate.setDate(today.getDate() - days + 1)
    startDate.setHours(0, 0, 0, 0)

    const startStr = formatDateTime(startDate)
    const endStr = formatDateTime(today)

    const rows = await executeSql<NotebookActivityRow>(`
      SELECT box as notebook_id, substr(created, 1, 8) as date, SUM(length) as words
      FROM blocks
      WHERE type = 'p'
        AND length > 0
        AND box IN (${idList})
        AND created >= '${startStr}'
        AND created <= '${endStr}'
      GROUP BY box, substr(created, 1, 8)
      ORDER BY date ASC
      LIMIT ${days * notebooks.length}
    `)

    const pivot = new Map<string, Map<string, number>>()
    if (rows) {
      for (const row of rows) {
        const nbId = row.notebook_id
        const dateStr = String(row.date)
        const words = Number(row.words || 0)
        if (!pivot.has(nbId)) {
          pivot.set(nbId, new Map())
        }
        pivot.get(nbId)!.set(dateStr, words)
      }
    }

    const result: NotebookActivityItem[] = []
    notebooks.forEach((nb) => {
      const dayMap = pivot.get(nb.id) || new Map()
      const dailyData: DailyWordCount[] = []

      for (let i = days - 1; i >= 0; i--) {
        const date = new Date(today)
        date.setDate(today.getDate() - i)
        date.setHours(0, 0, 0, 0)
        const words = dayMap.get(formatYmd(date)) || 0

        dailyData.push({
          date: formatDate(date),
          words,
          dateLabel: `${date.getMonth() + 1}/${date.getDate()}`,
        })
      }

      result.push({
        notebook: idToName.get(nb.id) || "",
        data: dailyData,
        color: colorById.get(nb.id) || "",
      })
    })

    return result
  } catch (error) {
    console.error("获取笔记本活跃度趋势失败:", error)
    return []
  }
}

export async function getMostProductiveNotebook(
  startStr: string,
  endStr: string,
): Promise<ReportData["mostProductiveNotebook"]> {
  try {
    const {
      notebooks,
      idList,
      idToName,
    } = await getOpenNotebooks()
    if (notebooks.length === 0) { return {
      name: "",
      words: 0,
    }
    }

    const rows = await executeSql<NotebookWordRow>(`
      SELECT box as notebook_id, SUM(length) as words
      FROM blocks
      WHERE type = 'p' AND length > 0 AND box IN (${idList})
        AND created >= '${startStr}' AND created <= '${endStr}'
      GROUP BY box
      ORDER BY words DESC
      LIMIT 1
    `)

    if (rows.length > 0) {
      return {
        name: idToName.get(rows[0].notebook_id) || "",
        words: Number(rows[0].words || 0),
      }
    }

    return {
      name: "",
      words: 0,
    }
  } catch {
    return {
      name: "",
      words: 0,
    }
  }
}
