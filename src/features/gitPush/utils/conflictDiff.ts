// 冲突块两侧内容的逐行差异：给冲突弹窗在写回前展示「当前 / 传入」的真实区别。
//
// 纯函数：只做行级 LCS 并复用 parseDiffLines 生成渲染模型，不触碰 DOM / git。
// 行数在调用前按预览上限截断（与侧边原文预览同口径），避免大块冲突的 O(m*n) 影响打开速度。
import { parseDiffLines, type DiffLine } from "./diffText"

/** 冲突块差异结果 */
export interface ConflictDiffResult {
  /** 可直接交给 DiffLines 的差异行（仅 ctx / add / del，不包含 hunk 头） */
  lines: DiffLine[]
  /** 任一侧因超过预览行数被截断（写回仍使用完整内容） */
  truncated: boolean
}

/**
 * 构造两个行数组的差异预览。
 *
 * 以 ours 为旧侧、theirs 为新侧：删除行（-）来自 ours，添加行（+）来自 theirs。
 * 行级 LCS 用于对齐相同行；不追求 git 风格的块分组，只保证顺序与最小增删。
 */
export function buildConflictHunkDiff(
  ours: readonly string[],
  theirs: readonly string[],
  previewLines = 80,
): ConflictDiffResult {
  const limit = Math.max(0, Math.floor(previewLines))
  const left = ours.slice(0, limit)
  const right = theirs.slice(0, limit)
  const m = left.length
  const n = right.length

  // LCS 长度表：dp[i][j] = left[i:] 与 right[j:] 的最长公共子序列长度
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0))
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i][j] = left[i] === right[j]
        ? dp[i + 1][j + 1] + 1
        : Math.max(dp[i + 1][j], dp[i][j + 1])
    }
  }

  const body: string[] = []
  let i = 0
  let j = 0
  while (i < m && j < n) {
    if (left[i] === right[j]) {
      body.push(` ${left[i]}`)
      i++
      j++
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      body.push(`-${left[i]}`)
      i++
    } else {
      body.push(`+${right[j]}`)
      j++
    }
  }
  while (i < m) body.push(`-${left[i++]}`)
  while (j < n) body.push(`+${right[j++]}`)

  // 空侧使用 0 起始（与 git 对新增/删除文件的 hunk 头一致）；
  // 这里只借 parseDiffLines 生成行类型与行内高亮，最终不暴露 hunk 头。
  const oldStart = m > 0 ? 1 : 0
  const newStart = n > 0 ? 1 : 0
  const header = `@@ -${oldStart},${m} +${newStart},${n} @@`
  const diffText = body.length > 0 ? `${header}\n${body.join("\n")}` : header
  const lines = parseDiffLines(diffText).filter(
    (line) => line.type === "ctx" || line.type === "add" || line.type === "del",
  )
  return {
    lines,
    truncated: ours.length > limit || theirs.length > limit,
  }
}
