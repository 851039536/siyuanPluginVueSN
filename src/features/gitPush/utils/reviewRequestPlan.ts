// 审阅流按文件回退取数的公共计划：只决定「哪些可见文件该发请求」，不执行 git。
import type { FileChange } from "../types/storage"
import { diffCacheKey } from "./diffText"

export type ReviewScope = "staged" | "unstaged"

export interface MissingDiffPlanOptions {
  visibleFiles: readonly FileChange[]
  scopeOf: (file: FileChange) => ReviewScope
  contextOf: (file: FileChange) => number
  /** 该键是否已有补丁文本（旧版本也算，用于刷新期间保留旧内容） */
  hasCached: (key: string) => boolean
  /** 该键的缓存是否与当前版本一致；提交内容不可变时恒为 true */
  isFresh: (key: string) => boolean
  isLoading: (key: string) => boolean
  inChangeset: (file: FileChange, scope: ReviewScope) => boolean
  isChangesetLoading: () => boolean
  shouldAutoLoad: (file: FileChange) => boolean
}

export interface MissingDiffRequest {
  file: FileChange
  scope: ReviewScope
  context: number
}

/**
 * 计划规则（工作区与提交共享）：
 * - 展开过上下文的文件只走按档位取数，不依赖整包变更集；
 * - 默认档优先整包补丁，不在变更集里（未跟踪 / 回退）才逐个取；
 * - 整包还在首屏加载时不抢跑，避免每个文件各 spawn 一个 git；
 * - 已有键必须同时「新鲜」才算命中；旧版本的占位会触发重取，但 loading 中不重复发。
 */
export function planMissingDiffRequests(opts: MissingDiffPlanOptions): MissingDiffRequest[] {
  const requests: MissingDiffRequest[] = []
  for (const file of opts.visibleFiles) {
    const scope = opts.scopeOf(file)
    const context = opts.contextOf(file)
    const key = diffCacheKey(file.path, scope === "staged", context)
    if (context > 0) {
      if (opts.hasCached(key) && opts.isFresh(key)) continue
      if (opts.isLoading(key)) continue
      requests.push({
        file,
        scope,
        context,
      })
      continue
    }
    if (opts.isChangesetLoading()) continue
    if (opts.inChangeset(file, scope)) continue
    if (!opts.shouldAutoLoad(file)) continue
    if (opts.hasCached(key) && opts.isFresh(key)) continue
    if (opts.isLoading(key)) continue
    requests.push({
      file,
      scope,
      context,
    })
  }
  return requests
}
