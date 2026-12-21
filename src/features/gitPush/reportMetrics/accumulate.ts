// gitPush 报告指标引擎 — 单遍累加器：一次遍历同时产出作者/文件/日与节奏四路聚合
//
// 背景：buildReportData 原顺序调用 aggregateAuthorStats / aggregateFileStats /
// aggregateDailyStats / buildRhythmStats 四次全量遍历（同一批 commits×files 被扫四遍，
// 每遍各自 Date.parse）。本累加器一次遍历完成四路，每提交只解析一次日期、
// 只造一次 Date 对象，口径逐项对齐原四函数（等价性由 accumulate.spec.ts 锁定）。
//
// 口径对齐要点（任一处写错都会与原实现不等价）：
// · 作者首/末时间：仅 ms > 0 参与，哨兵 0 语义与 aggregateAuthorStats 一致；
// · 文件最后修改：按 ms 比较取 lastIso（跨时区不能按字符串字典序）；
// · 日聚合：Date.parse 为 NaN 时跳过（含空串），本地日历日键；
// · 节奏：时段桶统计一切可解析时刻（含 ≤1970），星期/连续天只接受 parsed > 0。
import type { AuthorReportRow, CommitRhythmStats, DailyCommitStat } from "../types/report"
import { formatLocalDate } from "../utils/analysis"
import { finalizeAuthorRows, type AuthorAgg } from "./aggregateAuthor"
import type { FileAgg } from "./aggregateFile"
import { finalizeRhythmStats } from "./rhythm"
import type { NumstatCommit } from "./types"

/** 单遍累加的四路产物（与原四聚合器逐字段等价） */
export interface ReportAccumulation {
  authors: AuthorReportRow[]
  fileMap: Map<string, FileAgg>
  dailyStats: DailyCommitStat[]
  rhythm: CommitRhythmStats
}

/** 日聚合中间态（与 dailyStats 同形，收尾时补影线；影线外扩量须与 dailyStats 的 WICK_PAD_HOURS 一致） */
interface DailyAgg {
  open: number
  close: number
  count: number
}

/** 与 dailyStats 的 WICK_PAD_HOURS 同值（本文件无法导出该私有常量，故在此声明并由对拍测试锁定） */
const WICK_PAD_HOURS = 0.5
/** 与 rhythm 的 HOUR_BUCKET_STEP 同值（2 小时一桶；由对拍测试锁定） */
const HOUR_BUCKET_STEP = 2

/** 一次遍历同时完成作者/文件/日/节奏四路聚合（纯函数） */
export function accumulateReportCommits(commits: NumstatCommit[]): ReportAccumulation {
  const authorMap = new Map<string, AuthorAgg>()
  const fileMap = new Map<string, FileAgg>()
  const dailyMap = new Map<string, DailyAgg>()
  const weekdayCounts = new Array<number>(7).fill(0)
  const hourlyCounts = new Array<number>(12).fill(0)
  const rhythmDays = new Set<string>()

  for (const c of commits) {
    // ── 日期只解析一次，四路共用 ──
    // 一次 Date.parse 同时服务四路：NaN 折叠为 0（与 parseIsoMs 等价）；
    // parsedValid 单独记「能否解析」——恰落在 epoch 0 的合法时刻 ms 也为 0，
    // 旧日聚合照样计桶、旧节奏照样计入时段桶（只是不进星期/连击），
    // 不能用 ms==0 一刀切把合法 epoch 时刻误判为坏日期。
    const parsedMs = Date.parse(c.date)
    const parsedValid = !Number.isNaN(parsedMs)
    const ms = parsedValid ? parsedMs : 0

    // ── 作者聚合 ──
    let a = authorMap.get(c.author)
    if (!a) {
      a = {
        commits: 0, added: 0, deleted: 0, files: new Set(), fileMods: new Map(),
        firstDate: 0, lastDate: 0, firstIso: "", lastIso: "",
      }
      authorMap.set(c.author, a)
    }
    a.commits++
    if (ms > 0) {
      if (a.firstDate === 0 || ms < a.firstDate) { a.firstDate = ms; a.firstIso = c.date }
      if (ms > a.lastDate) { a.lastDate = ms; a.lastIso = c.date }
    }

    // ── 日聚合 + 节奏（同一 Date 对象） ──
    if (parsedValid) {
      const d = new Date(ms)
      // 日聚合：本地日历日键，open/close 为最早/最晚时刻（小时.分）
      const dateKey = formatLocalDate(d)
      const h = d.getHours() + d.getMinutes() / 60
      let daily = dailyMap.get(dateKey)
      if (!daily) {
        daily = { open: h, close: h, count: 0 }
        dailyMap.set(dateKey, daily)
      }
      if (h < daily.open) daily.open = h
      if (h > daily.close) daily.close = h
      daily.count++
      // 节奏：时段桶对一切可解析时刻计桶（含 ≤1970）；
      // 星期与连续天只接受正时间戳（与 buildRhythmStats 旧口径一致）
      hourlyCounts[Math.floor(h / HOUR_BUCKET_STEP)]++
      if (ms > 0) {
        weekdayCounts[d.getDay()]++
        rhythmDays.add(dateKey)
      }
    }

    // ── 文件聚合 + 作者行数 ──
    for (const f of c.files) {
      a.added += f.added
      a.deleted += f.deleted
      a.files.add(f.path)
      a.fileMods.set(f.path, (a.fileMods.get(f.path) ?? 0) + 1)

      let agg = fileMap.get(f.path)
      if (!agg) {
        agg = { modCount: 0, authors: new Set(), lastIso: "", lastMs: 0, added: 0, deleted: 0 }
        fileMap.set(f.path, agg)
      }
      agg.modCount++
      agg.added += f.added
      agg.deleted += f.deleted
      agg.authors.add(c.author)
      if (ms > agg.lastMs) {
        agg.lastMs = ms
        agg.lastIso = c.date
      }
    }
  }

  return {
    // 作者收尾复用 aggregateAuthor 的唯一实现（finalizeAuthorRows），
    // 排序与派生字段单点维护；遍历段已在上方单遍内完成，不再重复扫描
    authors: finalizeAuthorRows(authorMap),
    fileMap,
    dailyStats: finalizeDaily(dailyMap),
    // 节奏收尾复用 rhythm 的唯一实现（finalizeRhythmStats），桶步长单点维护
    rhythm: finalizeRhythmStats(weekdayCounts, hourlyCounts, rhythmDays),
  }
}

/** 日聚合收尾（排序 + 影线钳位，与 aggregateDailyStats 一致） */
function finalizeDaily(map: Map<string, DailyAgg>): DailyCommitStat[] {
  return [...map.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([date, a]) => ({
      date,
      open: a.open,
      close: a.close,
      high: Math.min(24, Math.max(a.open, a.close) + WICK_PAD_HOURS),
      low: Math.max(0, Math.min(a.open, a.close) - WICK_PAD_HOURS),
      count: a.count,
    }))
}
