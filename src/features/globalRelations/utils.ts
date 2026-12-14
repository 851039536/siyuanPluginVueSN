/**
 * 全局关系列表纯工具函数
 *
 * 与 Vue 响应式无关，可被 composable 与单元测试直接导入。
 * 职责：SQL 原始行 → 视图模型（文档对 / 方向 / 统计）的归一，以及截断切片。
 */
import type {
  GlobalRelationRow,
  GlobalRelationStats,
  RelationDoc,
} from "./types"

/** 主列表最大文档对数（超出后截断并在面板底部提示） */
export const MAX_RELATION_ROWS = 500

/** 单个方向的锚文本最多展示条数 */
export const DETAIL_ANCHOR_LIMIT = 50

/** 单个方向的反链/提及文档最多展示条数 */
export const DETAIL_BACKLINK_LIMIT = 20

/**
 * 主列表 SQL 原始行（字段均为 SQLite 返回的松散类型，需逐项归一）
 *
 * 列名与 composable 中聚合 SQL 的别名一一对应：aId/bId 为规范序文档对。
 */
export interface RawRelationPairRow {
  aId?: unknown
  aName?: unknown
  aHPath?: unknown
  bId?: unknown
  bName?: unknown
  bHPath?: unknown
  aToB?: unknown
  bToA?: unknown
}

/** 统计 SQL 原始行（单行聚合结果） */
export interface RawRelationStatsRow {
  total?: unknown
  docs?: unknown
  bidirectional?: unknown
  unidirectional?: unknown
}

/** 计数归一：非有限值或负数一律视为 0 */
function toCount(value: unknown): number {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : 0
}

/** 文档归一：id/name/hPath 统一为字符串（null/undefined → 空串） */
function toDoc(id: unknown, name: unknown, hPath: unknown): RelationDoc {
  return {
    id: String(id ?? ""),
    name: String(name ?? ""),
    hPath: String(hPath ?? ""),
  }
}

/**
 * 聚合行 → 关系行（文档对模型）
 *
 * - `refCount` = 两方向引用数之和
 * - `bidirectional` = 两方向都 > 0
 * - `pairKey` 用于 v-for key 与详情元素 id（aId/bId 已由 SQL 规范序保证稳定）
 */
export function mapRelationRow(raw: RawRelationPairRow): GlobalRelationRow {
  const docA = toDoc(raw.aId, raw.aName, raw.aHPath)
  const docB = toDoc(raw.bId, raw.bName, raw.bHPath)
  const aToB = toCount(raw.aToB)
  const bToA = toCount(raw.bToA)
  return {
    pairKey: `${docA.id}-${docB.id}`,
    docA,
    docB,
    aToB,
    bToA,
    refCount: aToB + bToA,
    bidirectional: aToB > 0 && bToA > 0,
  }
}

/**
 * 关系的左右展示顺序
 *
 * 单向关系按真实方向排布（左 = 引用方），双向关系按规范序（A 在左）。
 */
export function resolveRelationDisplay(row: GlobalRelationRow): {
  source: RelationDoc
  target: RelationDoc
} {
  // 仅 B→A 有引用 ⇒ 真实引用方是 docB
  if (row.aToB === 0 && row.bToA > 0) {
    return { source: row.docB, target: row.docA }
  }
  return { source: row.docA, target: row.docB }
}

/**
 * 超限切片：返回前 `max` 项并标记是否发生截断
 *
 * `max` 会被向下取整并钳制为 >= 0（负数按 0 处理，仍正确标记截断）。
 */
export function sliceWithTruncation<T>(
  list: readonly T[],
  max: number,
): { items: T[]; truncated: boolean } {
  const limit = Math.max(0, Math.floor(max))
  if (list.length <= limit) {
    return { items: list.slice(), truncated: false }
  }
  return { items: list.slice(0, limit), truncated: true }
}

/**
 * 统计行 → 统计模型
 *
 * `unidirectional` 优先取 SQL 值，缺失时由 `total - bidirectional` 推导，
 * 保证两张卡片（双向/单向）之和恒等于关系总数。
 */
export function mapRelationStats(
  raw: RawRelationStatsRow | null | undefined,
): GlobalRelationStats {
  const total = toCount(raw?.total)
  const bidirectional = toCount(raw?.bidirectional)
  const hasUnidirectional = raw?.unidirectional !== undefined && raw?.unidirectional !== null
  return {
    total,
    docs: toCount(raw?.docs),
    bidirectional,
    unidirectional: hasUnidirectional
      ? toCount(raw?.unidirectional)
      : Math.max(0, total - bidirectional),
  }
}

/**
 * 解析 refs.content 字段：可能是锚文本明文，也可能是 JSON 字符串/数组/对象
 * （思源在不同引用形态下写入的 content 结构不一致，需逐形态归一为可读文本）
 *
 * 实测 SiYuan 3.9.0 的 refs.content 为明文锚文本，JSON 分支属防御性兼容。
 */
export function parseAnchorText(raw: unknown): string {
  if (raw === null || raw === undefined) return ""
  if (typeof raw !== "string") {
    return String(raw)
  }
  const trimmed = raw.trim()
  if (!trimmed) return ""
  try {
    const parsed = JSON.parse(trimmed)
    if (typeof parsed === "string") return parsed
    if (Array.isArray(parsed)) {
      return parsed.filter((item) => typeof item === "string").join(" ")
    }
    if (parsed && typeof parsed === "object") {
      const text = (parsed as any).text
        ?? (parsed as any).content
        ?? (parsed as any).name
        ?? (parsed as any).anchor
      if (typeof text === "string" && text) return text
      return JSON.stringify(parsed)
    }
    return trimmed
  } catch {
    // 非 JSON，按明文返回
    return trimmed
  }
}
