// src/features/docAnalysis/utils/docQueryBuilder.spec.ts — 文档列表 SQL 组装（纯函数）
import { describe, expect, it } from "vitest"
import { buildDocQuerySql, DEFAULT_DOC_QUERY_LIMIT } from "./docQueryBuilder"

const EMPTY_CTX = { notebookCondition: "", excludeBookmarks: [] }

describe("buildDocQuerySql", () => {
  it("默认配置：带大小 JOIN 与书签 LEFT JOIN，使用默认排序与上限", () => {
    const sql = buildDocQuerySql({}, EMPTY_CTX)
    expect(sql).toContain("LEFT JOIN (")
    expect(sql).toContain("sw ON b.id = sw.root_id")
    expect(sql).toContain("LEFT JOIN (")
    expect(sql).toContain("bm ON b.id = bm.block_id")
    expect(sql).toContain("ORDER BY b.updated DESC")
    expect(sql).toContain(`LIMIT ${DEFAULT_DOC_QUERY_LIMIT}`)
    expect(sql).toContain("0 as ref_count, 0 as image_count,")
  })

  it("skipSizeJoin：不拼大小子查询，改用 NO_SIZE 投影", () => {
    const sql = buildDocQuerySql({ skipSizeJoin: true }, EMPTY_CTX)
    expect(sql).not.toContain("sw ON b.id = sw.root_id")
    expect(sql).toContain("0 as content_size")
    expect(sql).toContain("0 as word_count")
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

  it("自定义条件：extraWhere / extraJoin / orderBy / limit 全部按传入值拼接", () => {
    const sql = buildDocQuerySql(
      {
        extraWhere: "AND b.content LIKE '%foo%'",
        extraJoin: "INNER JOIN x ON b.id = x.id",
        orderBy: "word_count ASC",
        limit: 10,
        extraSelect: "1 as ref_count, 2 as image_count,",
      },
      { notebookCondition: "AND b.box = 'nb'", excludeBookmarks: [] },
    )
    expect(sql).toContain("AND b.box = 'nb'")
    expect(sql).toContain("AND b.content LIKE '%foo%'")
    expect(sql).toContain("INNER JOIN x ON b.id = x.id")
    expect(sql).toContain("ORDER BY word_count ASC")
    expect(sql).toContain("LIMIT 10")
    expect(sql).toContain("1 as ref_count, 2 as image_count,")
  })

  it("始终限定文档块类型", () => {
    expect(buildDocQuerySql({}, EMPTY_CTX)).toContain("WHERE b.type = 'd'")
  })
})
