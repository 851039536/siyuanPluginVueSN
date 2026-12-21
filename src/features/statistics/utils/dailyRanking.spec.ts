import {
  describe,
  expect,
  it,
} from "vitest"
import {
  buildDailyNotebookRankings,
  DAILY_RANKING_BEFORE_BUCKET,
  rankDailyNotebooks,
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
  it("字数与文件数均按基准累计 + 每日新增滚动，互不串改", () => {
    const rankings = buildDailyNotebookRankings(
      notebooks,
      [
        {
          notebookId: "nb-a",
          bucket: DAILY_RANKING_BEFORE_BUCKET,
          words: 100,
          docs: 2,
        },
        {
          notebookId: "nb-b",
          bucket: DAILY_RANKING_BEFORE_BUCKET,
          words: 40,
          docs: 5,
        },
        {
          notebookId: "nb-a",
          bucket: "2025-03-20",
          words: 20,
          docs: 1,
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
          docs: 2,
        },
        {
          notebookId: "nb-c",
          bucket: "2025-03-22",
          words: 5,
          docs: 1,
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
      row.cumulativeDocs,
    ])).toEqual([
      ["nb-a", 120, 3],
      ["nb-b", 100, 5],
    ])
    expect(rankings[0].totalWords).toBe(220)
    expect(rankings[0].totalDocs).toBe(8)

    expect(rankings[1].rows.map((row) => [
      row.notebookId,
      row.cumulativeWords,
      row.cumulativeDocs,
    ])).toEqual([
      ["nb-a", 120, 3],
      ["nb-b", 120, 7],
    ])
    expect(rankings[1].totalWords).toBe(240)
    expect(rankings[1].totalDocs).toBe(10)

    // 无新增的日期沿用两类累计；任一指标有值即保留原始累计，供不同指标独立过滤
    expect(rankings[2].rows.map((row) => [
      row.notebookId,
      row.cumulativeWords,
      row.cumulativeDocs,
    ])).toEqual([
      ["nb-a", 120, 3],
      ["nb-b", 120, 7],
      ["nb-c", 5, 1],
    ])
    expect(rankings[2].totalWords).toBe(245)
    expect(rankings[2].totalDocs).toBe(11)
  })

  it("无累计值的笔记本不上榜，缺失日期保留空完整榜单", () => {
    const rankings = buildDailyNotebookRankings(
      notebooks,
      [{
        notebookId: "nb-b",
        bucket: "2025-03-20",
        words: 8,
        docs: 1,
      }],
      ["2025-03-20", "2025-03-21", "2025-03-22"],
    )
    expect(rankings[0].rows.map((row) => row.notebookId)).toEqual(["nb-b"])
    expect(rankings[1].rows.map((row) => row.cumulativeWords)).toEqual([8])
    expect(rankings[1].rows.map((row) => row.cumulativeDocs)).toEqual([1])
    expect(rankings[2].rows.map((row) => row.notebookId)).toEqual(["nb-b"])
  })

  it("同一天的同本多桶记录合并，未知笔记本与无效数值不污染结果", () => {
    const rankings = buildDailyNotebookRankings(
      notebooks,
      [
        {
          notebookId: "nb-a",
          bucket: "2025-03-20",
          words: 2,
          docs: 1,
        },
        {
          notebookId: "nb-a",
          bucket: "2025-03-20",
          words: 3,
          docs: 2,
        },
        {
          notebookId: "unknown",
          bucket: "2025-03-20",
          words: 999,
          docs: 999,
        },
        {
          notebookId: "nb-b",
          bucket: "2025-03-20",
          words: 0,
          docs: 0,
        },
      ],
      ["2025-03-20"],
    )
    expect(rankings[0].rows).toEqual([{
      notebookId: "nb-a",
      notebookName: "甲",
      color: "#111111",
      cumulativeWords: 5,
      cumulativeDocs: 3,
    }])
    expect(rankings[0].totalWords).toBe(5)
    expect(rankings[0].totalDocs).toBe(3)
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
        totalDocs: 0,
      },
      {
        date: "2025-03-21",
        rows: [],
        totalWords: 0,
        totalDocs: 0,
      },
    ])
  })
})

describe("rankDailyNotebooks", () => {
  const rows = [
    {
      notebookId: "nb-a",
      notebookName: "甲",
      color: "#111111",
      cumulativeWords: 120,
      cumulativeDocs: 3,
    },
    {
      notebookId: "nb-b",
      notebookName: "乙",
      color: "#222222",
      cumulativeWords: 120,
      cumulativeDocs: 7,
    },
    {
      notebookId: "nb-c",
      notebookName: "丙",
      color: "#333333",
      cumulativeWords: 5,
      cumulativeDocs: 1,
    },
    {
      notebookId: "nb-d",
      notebookName: "丁",
      color: "#444444",
      cumulativeWords: 0,
      cumulativeDocs: 4,
    },
  ]

  it("字数排行：同分并列并跳号，原行保持稳定", () => {
    const ranked = rankDailyNotebooks(rows, "words")
    expect(ranked.map((row) => [
      row.notebookId,
      row.cumulativeWords,
      row.rank,
    ])).toEqual([
      ["nb-a", 120, 1],
      ["nb-b", 120, 1],
      ["nb-c", 5, 3],
    ])
    expect(rows.map((row) => row.notebookId)).toEqual([
      "nb-a",
      "nb-b",
      "nb-c",
      "nb-d",
    ])
  })

  it("文件数排行：按文件累计独立排序与过滤，不受字数名次影响", () => {
    const ranked = rankDailyNotebooks(rows, "docs")
    expect(ranked.map((row) => [
      row.notebookId,
      row.cumulativeDocs,
      row.rank,
    ])).toEqual([
      ["nb-b", 7, 1],
      ["nb-d", 4, 2],
      ["nb-a", 3, 3],
      ["nb-c", 1, 4],
    ])
  })

  it("没有对应指标累计值的笔记本不进入该指标榜单", () => {
    expect(rankDailyNotebooks(rows, "words").some((row) => row.notebookId === "nb-d")).toBe(false)
    expect(rankDailyNotebooks([
      {
        ...rows[0],
        cumulativeWords: 0,
      },
    ], "words")).toEqual([])
  })
})
