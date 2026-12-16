// diff 行链接选择：同一侧（旧文件 / 新文件）上的单选与 Shift 连续范围选择（纯函数）。
//
// 与「行级暂存」的勾选集完全独立：那个集合按 patchLineId 勾选可暂存行，
// 这里只关心供复制引用 / 永久链接的行号区间，不参与任何写操作。
export type DiffLineSide = "old" | "new"

/** 当前行链接选择：side + 锚点 + 含端点的范围 */
export interface DiffLineSelection {
  side: DiffLineSide
  /** Shift 扩展的固定起点 */
  anchor: number
  start: number
  end: number
}

/** 单击一行：建立单选，锚点即该行 */
export function selectDiffLine(side: DiffLineSide, line: number): DiffLineSelection {
  return { side, anchor: line, start: line, end: line }
}

/**
 * Shift+点击：同一侧保留锚点扩展范围；不同侧或尚无选择时按单击处理。
 */
export function extendDiffLineSelection(
  current: DiffLineSelection | null,
  side: DiffLineSide,
  line: number,
): DiffLineSelection {
  if (!current || current.side !== side) return selectDiffLine(side, line)
  return {
    side,
    anchor: current.anchor,
    start: Math.min(current.anchor, line),
    end: Math.max(current.anchor, line),
  }
}

/**
 * 行号点击入口。
 * - shift=true：扩展现有选区（跨侧则重开）；
 * - shift=false：单击同一行时取消（再点一次收起工具栏），其余情况重新单选。
 */
export function clickDiffLineSelection(
  current: DiffLineSelection | null,
  side: DiffLineSide,
  line: number,
  shift: boolean,
): DiffLineSelection | null {
  if (shift) return extendDiffLineSelection(current, side, line)
  if (
    current
    && current.side === side
    && current.start === line
    && current.end === line
  ) return null
  return selectDiffLine(side, line)
}

/** 某侧某行号是否落在当前选区内（两侧互斥，另一侧永远 false） */
export function isDiffLineSelected(
  current: DiffLineSelection | null,
  side: DiffLineSide,
  line: number,
): boolean {
  if (!current || current.side !== side) return false
  return line >= current.start && line <= current.end
}
