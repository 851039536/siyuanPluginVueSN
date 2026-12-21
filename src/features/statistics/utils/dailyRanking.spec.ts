import {
  describe,
  expect,
  it,
} from "vitest"
import {
  buildDailyNotebookRankings,
  DAILY_RANKING_BEFORE_BUCKET,
  resolveDailyRankingDates,
} from "./dailyRanking"

const notebooks = [
  {
    notebookId: "nb-a",
    notebookName: "甲",
    color: "#111111",
  },
  {
    notebookId: "nb-b",
    notebookName: "乙",
    color: "#222222",
  },
  {
    notebookId: "nb-c",
    notebookName: "丙",
    color: "#333333",
  },
]

describe("resolveDailyRankingDates", () => {
  it("闭区间跨月并包含闰日", () => {
    const result = resolveDailyRankingDates("2024-02-28", "2024-03-01", {
      today: "2024-03-10",
    })
    expect(result).toEqual({
      ok: true,
      dates: ["2024-02-28", "2024-02-29", "2024-03-01"],
    })
  })

  it("闭区间跨年", () => {
    const result = resolveDailyRankingDates("2025-12-30", "2026-01-02", {
      today: "2026-01-05",
    })
    expect(result.ok && result.dates).toEqual([
      "2025-12-30",
      "2025-12-31",
      "2026-01-01",
      "2026-01-02",
    ])
  })

  it("拒绝不存在的日期、反向范围、未来日期和超长范围", () => {
    expect(resolveDailyRankingDates("2025-02-30", "2025-03-01", {
      today: "2025-03-01",
    })).toEqual({
      ok: false,
      reason: "date-invalid",
    })
    expect(resolveDailyRankingDates("2025-03-02", "2025-03-01", {
      today: "2025-03-02",
    })).toEqual({
      ok: false,
      reason: "range-reversed",
    })
    expect(resolveDailyRankingDates("2025-03-01", "2025-03-02", {
      today: "2025-03-01",
    })).toEqual({
      ok: false,
      reason: "date-future",
    })
    expect(resolveDailyRankingDates("2025-01-01", "2025-02-01", {
      today: "2025-03-01",
    })).toEqual({
      ok: false,
      reason: "range-too-long",
    })
  })

  it("恰好 31 天可查询", () => {
    const result = resolveDailyRankingDates("2025-01-01", "2025-01-31", {
      today: "2025-02-01",
    })
    expect(result.ok && result.dates.length).toBe(31)
  })
})

describe("buildDailyNotebookRankings", () => {
  it("基准累计 + 每日新增滚动展开，完整保留每日所有上榜项", () => {
    const rankings = buildDailyNotebookRankings(
      notebooks,
      [
        {
          notebookId: "nb-a",
          bucket: DAILY_RANKING_BEFORE_BUCKET,
          words: 100,
        },
        {
          notebookId: "nb-b",
          bucket: DAILY_RANKING_BEFORE_BUCKET,
          words: 40,
        },
        {
          notebookId: "nb-a",
          bucket: "2025-03-20",
          words: 20,
        },
        {
          notebookId: "nb-b",
          bucket: "2025-03-20",
          words: 60,
        },
        {
          notebookId: "nb-b",
          bucket: "2025-03-21",
          words: 20,
        },
        {
          notebookId: "nb-c",
          bucket: "2025-03-22",
          words: 5,
        },
      ],
      ["2025-03-20", "2025-03-21", "2025-03-22"],
    )

    expect(rankings.map((item) => item.date)).toEqual([
      "2025-03-20",
      "2025-03-21",
      "2025-03-22",
    ])
    expect(rankings[0].rows.map((row) => [
      row.notebookId,
      row.cumulativeWords,
      row.rank,
    ])).toEqual([
      ["nb-a", 120, 1],
      ["nb-b", 100, 2],
    ])
    expect(rankings[0].totalWords).toBe(220)

    // 同分共享名次；列表仍包含全部同分项
    expect(rankings[1].rows.map((row) => [
      row.notebookId,
      row.cumulativeWords,
      row.rank,
    ])).toEqual([
      ["nb-a", 120, 1],
      ["nb-b", 120, 1],
    ])
    expect(rankings[1].totalWords).toBe(240)

    // 无新增的日期沿用累计；后出现且同分的项排在后面，则下一名次跳号
    expect(rankings[2].rows.map((row) => [
      row.notebookId,
      row.cumulativeWords,
      row.rank,
    ])).toEqual([
      ["nb-a", 120, 1],
      ["nb-b", 120, 1],
      ["nb-c", 5, 3],
    ])
    expect(rankings[2].totalWords).toBe(245)
  })

  it("无累计值的笔记本不上榜，缺失日期保留空完整榜单", () => {
    const rankings = buildDailyNotebookRankings(
      notebooks,
      [{
        notebookId: "nb-b",
        bucket: "2025-03-20",
        words: 8,
      }],
      ["2025-03-20", "2025-03-21", "2025-03-22"],
    )
    expect(rankings[0].rows.map((row) => row.notebookId)).toEqual(["nb-b"])
    expect(rankings[1].rows.map((row) => row.cumulativeWords)).toEqual([8])
    expect(rankings[2].rows.map((row) => row.notebookId)).toEqual(["nb-b"])
  })

  it("同一天的同本多桶记录合并，未知笔记本与无效字数不污染结果", () => {
    const rankings = buildDailyNotebookRankings(
      notebooks,
      [
        {
          notebookId: "nb-a",
          bucket: "2025-03-20",
          words: 2,
        },
        {
          notebookId: "nb-a",
          bucket: "2025-03-20",
          words: 3,
        },
        {
          notebookId: "unknown",
          bucket: "2025-03-20",
          words: 999,
        },
        {
          notebookId: "nb-b",
          bucket: "2025-03-20",
          words: 0,
        },
      ],
      ["2025-03-20"],
    )
    expect(rankings[0].rows).toEqual([{
      notebookId: "nb-a",
      notebookName: "甲",
      color: "#111111",
      cumulativeWords: 5,
      rank: 1,
    }])
    expect(rankings[0].totalWords).toBe(5)
  })

  it("所有日期都没有记录时返回按日期排列的空行", () => {
    const rankings = buildDailyNotebookRankings(
      notebooks,
      [],
      ["2025-03-20", "2025-03-21"],
    )
    expect(rankings).toEqual([
      {
        date: "2025-03-20",
        rows: [],
        totalWords: 0,
      },
      {
        date: "2025-03-21",
        rows: [],
        totalWords: 0,
      },
    ])
  })
})
