// 每日累计排行查询：按创建日期归集当前正文段落与文档，滚动计算各日完整榜单

import type { DailyNotebookRanking } from "../types"
import {
  type DailyRankingAmountBucket,
  buildDailyNotebookRankings,
  DAILY_RANKING_BEFORE_BUCKET,
  parseLocalDateString,
  resolveDailyRankingDates,
} from "../utils/dailyRanking"
import { toDashedYmd } from "../utils"
import {
  executeSql,
  formatDateTime,
} from "./executeSql"
import { getOpenNotebooks } from "./notebookDirectory"

interface DailyRankingWordsSqlRow {
  notebook_id: string
  bucket: string
  words: number | string
}

interface DailyRankingDocsSqlRow {
  notebook_id: string
  bucket: string
  docs: number | string
}

/**
 * 查询闭区间内每天的完整笔记本累计排行榜。
 * 估算口径：按非空正文段落当前 length 与文档块数量、按创建日期归集，不代表历史某日的真实快照。
 * 非法范围、目录或 SQL 失败均抛错，由视图区分失败与空结果。
 */
export async function getDailyNotebookRankings(
  startDate: string,
  endDate: string,
): Promise<DailyNotebookRanking[]> {
  const range = resolveDailyRankingDates(startDate, endDate)
  if (!range.ok) {
    throw new Error(`每日排行日期范围无效: ${range.reason}`)
  }
  const dates = range.dates

  const {
    notebooks,
    idList,
    idToName,
    colorById,
  } = await getOpenNotebooks()
  if (notebooks.length === 0) {
    return dates.map((date) => ({
      date,
      rows: [],
      totalWords: 0,
      totalDocs: 0,
    }))
  }

  const start = parseLocalDateString(startDate)
  const end = parseLocalDateString(endDate)
  if (!start || !end) {
    throw new Error("每日排行日期解析失败")
  }
  const startBoundary = formatDateTime(start)
  const endExclusive = new Date(end.getFullYear(), end.getMonth(), end.getDate() + 1)
  const endBoundary = formatDateTime(endExclusive)
  // 每个笔记本每类指标最多产生「开始日前基准桶 + 范围内每日桶」，显式 LIMIT 不截断完整排行。
  const rowLimit = (dates.length + 1) * notebooks.length
  const bucketExpression = `CASE WHEN created < '${startBoundary}' THEN '${DAILY_RANKING_BEFORE_BUCKET}' ELSE substr(created, 1, 8) END`

  const [wordRows, docRows] = await Promise.all([
    executeSql<DailyRankingWordsSqlRow>(`
      SELECT box as notebook_id,
             ${bucketExpression} as bucket,
             SUM(length) as words
      FROM blocks
      WHERE type = 'p'
        AND length > 0
        AND box IN (${idList})
        AND created < '${endBoundary}'
      GROUP BY box, ${bucketExpression}
      ORDER BY notebook_id ASC, bucket ASC
      LIMIT ${rowLimit}
    `),
    executeSql<DailyRankingDocsSqlRow>(`
      SELECT box as notebook_id,
             ${bucketExpression} as bucket,
             COUNT(*) as docs
      FROM blocks
      WHERE type = 'd'
        AND box IN (${idList})
        AND created < '${endBoundary}'
      GROUP BY box, ${bucketExpression}
      ORDER BY notebook_id ASC, bucket ASC
      LIMIT ${rowLimit}
    `),
  ])

  const bucketMap = new Map<string, DailyRankingAmountBucket>()
  const getBucket = (notebookId: string, rawBucket: string): DailyRankingAmountBucket => {
    const bucket = rawBucket === DAILY_RANKING_BEFORE_BUCKET
      ? DAILY_RANKING_BEFORE_BUCKET
      : toDashedYmd(String(rawBucket))
    const key = `${notebookId}\u0000${bucket}`
    let amount = bucketMap.get(key)
    if (!amount) {
      amount = {
        notebookId,
        bucket,
      }
      bucketMap.set(key, amount)
    }
    return amount
  }
  for (const row of wordRows) {
    const amount = getBucket(row.notebook_id, row.bucket)
    amount.words = (amount.words ?? 0) + Number(row.words || 0)
  }
  for (const row of docRows) {
    const amount = getBucket(row.notebook_id, row.bucket)
    amount.docs = (amount.docs ?? 0) + Number(row.docs || 0)
  }

  return buildDailyNotebookRankings(
    notebooks.map((notebook) => ({
      notebookId: notebook.id,
      notebookName: idToName.get(notebook.id) || "",
      color: colorById.get(notebook.id) || "",
    })),
    Array.from(bucketMap.values()),
    dates,
  )
}
