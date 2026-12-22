// 审阅流的查看范围（暂存 / 未暂存）辅助：范围钉住只是视图意图，不能盖过文件真实状态。

export interface ScopeFileState {
  path: string
  staged: boolean
  /** 是否还有未暂存改动（porcelain 的 Y 列）；缺省时按 staged=false 视为未暂存 */
  unstaged?: boolean
}

/** 文件此刻是否真的有这一侧的差异可看 */
export function isReviewScopeAvailable(file: ScopeFileState, staged: boolean): boolean {
  if (staged) return !!file.staged
  return !!file.unstaged || !file.staged
}

/**
 * 文件状态变化后裁掉已经不存在的那一侧范围意图。
 * 无需修改时返回原对象（保持引用稳定，避免触发无效重渲染）。
 */
export function reconcileScopeOverrides<T extends Record<string, boolean>>(
  overrides: T,
  files: readonly ScopeFileState[],
): T {
  const byPath = new Map(files.map((file) => [file.path, file]))
  let next: Record<string, boolean> | null = null
  for (const [path, staged] of Object.entries(overrides)) {
    const file = byPath.get(path)
    if (file && isReviewScopeAvailable(file, staged)) continue
    if (!next) next = { ...overrides }
    delete next[path]
  }
  return (next ?? overrides) as T
}
