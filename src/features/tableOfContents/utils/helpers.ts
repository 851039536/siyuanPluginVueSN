/**
 * 目录索引工具函数
 */
import * as api from "@/api"
import { getCurrentBlockId } from "@/utils/domUtils"
import { getActiveEditorInfo } from "@/utils/siyuanEditor"

/** 当前文档/块上下文 */
export interface CurrentContext {
  docId: string | null
  blockId: string | null
}

/**
 * 一次性获取当前文档 ID 和块 ID，避免分开调用时的重复 DOM 遍历。
 * 优先通过光标所在块获取，其次使用共享的当前编辑器解析。
 */
export async function getCurrentContext(): Promise<CurrentContext> {
  const blockId = getCurrentBlockId()

  if (blockId) {
    const docId = await api.getDocIdByBlockId(blockId)
    if (docId) { return {
      docId,
      blockId,
    }
    }
  }

  // 降级：官方 getActiveEditor → getAllEditor → DOM（与 AI 面板共用同一套兜底）
  const docId = getActiveEditorInfo()?.id ?? null
  return {
    docId,
    blockId,
  }
}

/**
 * 转义SQL字符串,防止SQL注入
 */
export function escapeSqlString(str: string): string {
  if (!str) return ""
  // 转义单引号,防止SQL注入
  return str.replace(/'/g, "''")
}

/** 单文档索引块查询上限：显式 LIMIT 绕开思源 SQL 默认 64 行截断 */
const INDEX_BLOCK_QUERY_LIMIT = 10000

/**
 * 查找文档中该类型的所有索引块 ID。
 * 第一步：通过 ial LIKE 找到候选块，第二步：通过 getBlockAttrs 过滤类型。
 * 与开源项目 Szerelem0617/siyuan-plugins-index 模式完全一致。
 */
export async function findExistingIndexBlockIds(
  docId: string,
  indexType: string,
): Promise<string[]> {
  const safeDocId = escapeSqlString(docId)

  try {
    const rows = await api.sql(`
      SELECT b.id
      FROM blocks b
      WHERE b.root_id = '${safeDocId}'
      AND b.ial LIKE '%custom-toc-type%'
      ORDER BY b.sort ASC
      LIMIT ${INDEX_BLOCK_QUERY_LIMIT}
    `)

    if (!rows || rows.length === 0) return []
    if (rows.length >= INDEX_BLOCK_QUERY_LIMIT) {
      console.warn(`[tableOfContents] 索引块查询达到上限 ${INDEX_BLOCK_QUERY_LIMIT}，结果可能不完整`)
    }

    const attrPromises = rows.map((r: any) => api.getBlockAttrs(r.id))
    const allAttrs = await Promise.all(attrPromises)

    return rows
      .filter((_: any, i: number) => allAttrs[i]?.["custom-toc-type"] === indexType)
      .map((r: any) => r.id)
  } catch (error) {
    console.error("查找索引块失败:", error)
    return []
  }
}
