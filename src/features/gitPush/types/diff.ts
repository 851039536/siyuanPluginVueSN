// gitPush 差异取数结果类型（把「无差异」与「二进制 / 超限 / 失败」分开，避免静默空态）

/**
 * 单文件差异的取数状态：
 * - ok：正常补丁
 * - empty：确实没有差异
 * - binary：二进制文件（git 未输出补丁）
 * - tooLarge：输出超过缓冲区上限
 * - error：git 执行失败
 */
export type DiffStatus = "ok" | "empty" | "binary" | "tooLarge" | "error"

export interface FileDiffResult {
  status: DiffStatus
  text: string
}

/**
 * diff 内单个代码块（hunk）可执行的写操作：
 * - stage：暂存到 index（未暂存范围）
 * - unstage：从 index 撤下（已暂存范围）
 * - discard：丢弃工作区改动（未暂存范围，破坏性）
 */
export type DiffHunkAction = "stage" | "unstage" | "discard"

/** 图片差异的一侧（与 ImageDiffOps 的返回结构兼容，避免类型层反向依赖 manager） */
export interface DiffImageSide {
  status: "ok" | "missing" | "tooLarge"
  dataUrl?: string
  bytes?: number
}

export interface DiffImagePair {
  before: DiffImageSide
  after: DiffImageSide
}

/**
 * 审阅流适配器提供给文件段的图片预览状态。
 * version 用于让文件段在版本前进后重新发起取数；数据本身由适配器缓存。
 */
export interface DiffImageState {
  version: number
  loading: boolean
  error: string
  data?: DiffImagePair
}
