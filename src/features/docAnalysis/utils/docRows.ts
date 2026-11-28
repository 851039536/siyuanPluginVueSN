/**
 * 文档分析功能 - SQL 行映射为文档信息（纯函数，便于单测/复用）
 */
import type { DocInfo } from "../types/index"

/** 把文档查询行映射为 DocInfo（缺省字段给出可读兜底值） */
export function mapRowsToDocs(rows: any[], notebookMap: Map<string, string>): DocInfo[] {
  return rows.map((row: any) => ({
    id: row.doc_id,
    title: row.doc_title || "无标题",
    hpath: row.doc_path || "",
    notebookId: row.notebook_id || "",
    notebookName: notebookMap.get(row.notebook_id) || "未知笔记本",
    contentSize: row.content_size || 0,
    wordCount: row.word_count || 0,
    updated: row.doc_updated || undefined,
    created: row.doc_created || undefined,
    depth: row.doc_depth ?? undefined,
    refCount: row.ref_count ?? undefined,
    imageCount: row.image_count ?? undefined,
    bookmark: row.bookmark || undefined,
  }))
}
