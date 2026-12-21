// 单遍累加器等价回归：accumulateReportCommits 必须与原四聚合器
// （aggregateAuthorStats / aggregateFileStats / aggregateDailyStats / buildRhythmStats）
// 逐字段等价。cs 用确定性合成数据（含坏日期、≤1970 时间、跨时区偏移、
// 同一文件多作者、文件重复出现于同一提交等边界），任何一处口径漂移都会红。
import { describe, expect, it } from "vitest"
import { accumulateReportCommits } from "./accumulate"
import { aggregateAuthorStats } from "./aggregateAuthor"
import { aggregateFileStats } from "./aggregateFile"
import { aggregateDailyStats } from "./dailyStats"
import { buildRhythmStats } from "./rhythm"
import type { NumstatCommit } from "./types"

/** 确定性合成数据：覆盖空文件提交、坏日期、≤1970、时区偏移 */
function syntheticCommits(): NumstatCommit[] {
  return [
    {
      author: "alice",
      date: "2026-01-05T01:10:00+08:00",
      files: [
        { path: "src/a.ts", added: 10, deleted: 2 },
        { path: "src/b.ts", added: 5, deleted: 1 },
      ],
    },
    {
      author: "bob",
      date: "2026-01-05T14:30:00Z",
      files: [{ path: "src/a.ts", added: 3, deleted: 4 }],
    },
    {
      author: "alice",
      date: "2026-01-06T09:00:00+08:00",
      files: [
        { path: "src/a.ts", added: 1, deleted: 0 },
        { path: "README.md", added: 20, deleted: 0 },
      ],
    },
    {
      author: "carol",
      date: "not-a-date",
      files: [{ path: "src/c.ts", added: 7, deleted: 7 }],
    },
    {
      author: "carol",
      date: "1969-12-31T16:00:00-08:00",
      files: [{ path: "src/c.ts", added: 1, deleted: 1 }],
    },
    {
      author: "bob",
      date: "2026-01-05T14:40:00Z",
      files: [],
    },
    {
      author: "alice",
      date: "2024-01-15T23:00:00+01:00",
      files: [{ path: "src/a.ts", added: 2, deleted: 2 }],
    },
    {
      author: "bob",
      date: "2024-01-15T22:30:00Z",
      files: [{ path: "src/a.ts", added: 4, deleted: 0 }],
    },
  ]
}

describe("accumulateReportCommits —— 与四聚合器逐字段等价", () => {
  it("同一提交集四路产物与原聚合器完全一致", () => {
    const commits = syntheticCommits()
    const acc = accumulateReportCommits(commits)

    expect(acc.authors).toEqual(aggregateAuthorStats(commits))
    expect(acc.fileMap).toEqual(aggregateFileStats(commits))
    expect(acc.dailyStats).toEqual(aggregateDailyStats(commits))
    expect(acc.rhythm).toEqual(buildRhythmStats(commits))
  })

  it("空输入：四路产物与原聚合器空结果一致", () => {
    const acc = accumulateReportCommits([])

    expect(acc.authors).toEqual([])
    expect(acc.fileMap.size).toBe(0)
    expect(acc.dailyStats).toEqual([])
    expect(acc.rhythm).toEqual(buildRhythmStats([]))
  })

  it("全部日期非法：作者/文件聚合仍计行数，日与节奏按旧口径跳过", () => {
    const commits: NumstatCommit[] = [
      { author: "x", date: "", files: [{ path: "a.ts", added: 1, deleted: 1 }] },
      { author: "x", date: "garbage", files: [{ path: "a.ts", added: 2, deleted: 0 }] },
    ]
    const acc = accumulateReportCommits(commits)

    expect(acc.authors).toEqual(aggregateAuthorStats(commits))
    expect(acc.fileMap).toEqual(aggregateFileStats(commits))
    expect(acc.dailyStats).toEqual([])
    expect(acc.rhythm.weekday.every((w) => w.count === 0)).toBe(true)
    expect(acc.rhythm.hourly.every((h) => h.count === 0)).toBe(true)
  })

  it("≤1970 有效时刻：时段桶计入、星期与连续天不计（旧口径）", () => {
    const commits: NumstatCommit[] = [
      { author: "x", date: "1969-12-31T16:00:00-08:00", files: [] },
    ]
    const acc = accumulateReportCommits(commits)

    expect(acc.rhythm).toEqual(buildRhythmStats(commits))
    // 时段桶有 1 次计数；星期全零
    expect(acc.rhythm.hourly.reduce((s, h) => s + h.count, 0)).toBe(1)
    expect(acc.rhythm.weekday.every((w) => w.count === 0)).toBe(true)
    // 日聚合不按 >0 过滤（Date.parse 有效即可），与旧实现一致
    expect(acc.dailyStats).toEqual(aggregateDailyStats(commits))
  })

  it("大合成集（确定性生成）仍逐字段等价", () => {
    const commits: NumstatCommit[] = []
    const authors = ["alice", "bob", "carol", "dave"]
    for (let i = 0; i < 600; i++) {
      const day = 1 + (i % 28)
      const hour = i % 24
      commits.push({
        author: authors[i % authors.length],
        date: `2026-02-${String(day).padStart(2, "0")}T${String(hour).padStart(2, "0")}:15:00+08:00`,
        files: [
          { path: `src/f${i % 17}.ts`, added: i % 9, deleted: i % 5 },
          { path: `src/g${i % 7}.tsx`, added: 1, deleted: 0 },
        ],
      })
    }
    const acc = accumulateReportCommits(commits)

    expect(acc.authors).toEqual(aggregateAuthorStats(commits))
    expect(acc.fileMap).toEqual(aggregateFileStats(commits))
    expect(acc.dailyStats).toEqual(aggregateDailyStats(commits))
    expect(acc.rhythm).toEqual(buildRhythmStats(commits))
  })
})
