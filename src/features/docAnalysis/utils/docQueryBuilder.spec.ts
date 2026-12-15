// src/features/docAnalysis/utils/docQueryBuilder.spec.ts — 文档列表 SQL 组装（纯函数）
import { describe, expect, it } from "vitest"
import type { FilterOptions } from "../types/index"
import { buildDocQuerySql, buildDocSearchWhere, DEFAULT_DOC_QUERY_LIMIT } from "./docQueryBuilder"

const EMPTY_CTX = { notebookCondition: "", excludeBookmarks: [] }
const EMPTY_FILTERS: FilterOptions = {
  titleKeyword: "",
  contentKeyword: "",
  notebookId: "",
  sortField: "wordCount",
  sortOrder: "asc",
  wordCountMin: 0,
  wordCountMax: 0,
  bookmarkName: "",
}

describe("buildDocQuerySql", () => {
  it("默认配置：带大小 JOIN 与书签 LEFT JOIN，使用默认排序与上限", () => {
    const sql = buildDocQuerySql({}, EMPTY_CTX)
    expect(sql).toContain("LEFT JOIN (")
    expect(sql).toContain("sw ON b.id = sw.root_id")
    expect(sql).toContain("LEFT JOIN (")
    expect(sql).toContain("bm ON b.id = bm.block_id")
    expect(sql).toContain("ORDER BY b.updated DESC")
    expect(sql).toContain(`LIMIT ${DEFAULT_DOC_QUERY_LIMIT}`)
    expect(sql).toContain("COALESCE(r.ref_count, 0) as ref_count")
    expect(sql).toContain("COALESCE(img.image_count, 0) as image_count")
  })

  it("bookmarkInner：书签子查询用 INNER JOIN", () => {
    const sql = buildDocQuerySql({ bookmarkInner: true }, EMPTY_CTX)
    expect(sql).toContain("INNER JOIN (")
    expect(sql).toContain("bm ON b.id = bm.block_id")
  })

  it("excludeBookmarked：有排除书签时追加 NOT IN 子句", () => {
    const withBookmark = buildDocQuerySql(
      { excludeBookmarked: true },
      { notebookCondition: "", excludeBookmarks: ["归档", "无"] },
    )
    expect(withBookmark).toContain("b.id NOT IN (SELECT block_id FROM attributes")
    expect(withBookmark).toContain("'归档'")
    expect(withBookmark).toContain("'无'")

    const withoutBookmark = buildDocQuerySql(
      { excludeBookmarked: true },
      { notebookCondition: "", excludeBookmarks: [] },
    )
    expect(withoutBookmark).not.toContain("NOT IN (SELECT block_id FROM attributes")
  })

  it("未开启 excludeBookmarked：即使传入排除书签也不拼接", () => {
    const sql = buildDocQuerySql({}, { notebookCondition: "", excludeBookmarks: ["归档"] })
    expect(sql).not.toContain("NOT IN (SELECT block_id FROM attributes")
  })

  it("自定义条件：extraWhere / orderBy / limit 全部按传入值拼接", () => {
    const sql = buildDocQuerySql(
      {
        extraWhere: "AND b.content LIKE '%foo%'",
        orderBy: "word_count ASC",
        limit: 10,
      },
      { notebookCondition: "AND b.box = 'nb'", excludeBookmarks: [] },
    )
    expect(sql).toContain("AND b.box = 'nb'")
    expect(sql).toContain("AND b.content LIKE '%foo%'")
    expect(sql).toContain("ORDER BY word_count ASC")
    expect(sql).toContain("LIMIT 10")
  })

  it("始终限定文档块类型", () => {
    expect(buildDocQuerySql({}, EMPTY_CTX)).toContain("WHERE b.type = 'd'")
  })
})

describe("buildDocSearchWhere", () => {
  it("空条件不产生任何过滤子句", () => {
    expect(buildDocSearchWhere(EMPTY_FILTERS)).toBe("")
  })

  it("组合标题、全文、书签与字符量条件，并转义引号", () => {
    const where = buildDocSearchWhere({
      ...EMPTY_FILTERS,
      titleKeyword: "O'Brien",
      contentKeyword: "细则",
      bookmarkName: "待发布",
      wordCountMin: 100,
      wordCountMax: 2000,
    })
    expect(where).toContain("b.content LIKE '%O''Brien%'")
    expect(where).toContain("SELECT DISTINCT root_id FROM blocks")
    expect(where).toContain("name='bookmark' AND value='待发布'")
    expect(where).toContain("sw.total_word_count, 0) >= 100")
    expect(where).toContain("sw.total_word_count, 0) <= 2000")
  })
})
