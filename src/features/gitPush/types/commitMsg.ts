// AI 提交信息生成的结果契约（类型层叶子模块，可被 composable / manager / UI 共同引用）
//
// 为什么单独成模块：结果类型原先定义在 managers/CommitMsgGenerator.ts，导致 composable
// 与门面为了一个类型去 import 整个生成器模块。生成链路的「降级语义」是跨层契约，
// 放在类型层才不会随实现搬家。

/** 降级原因（source 为 heuristic 时必有值，UI 据此给出不同的排查方向） */
export type CommitAiFallbackReason =
  /** 未配置 AI 密钥：该去设置里填 Key */
  | "no-key"
  /** 暂存区/提交里没有可分析的改动：不是故障 */
  | "no-diff"
  /** 调用失败（网络、鉴权、超时、端点配置）：可重试或换模型 */
  | "api-error"
  /** 有返回但不符合提交规则：可重试或检查规则/模型 */
  | "invalid-format"
  /**
   * 返回的是模型的分析/推理过程而不是提交信息：可重试或换模型。
   * 与 invalid-format 分开，是因为用户对这两种情况的处置完全不同 —— 前者要改提示/换模型，
   * 后者只需按规则改文案；混在一起会把排查方向带偏（历史上 d2f2df8 就是这么混过去的）。
   */
  | "reasoning-leak"

/**
 * 提交信息生成结果。
 *
 * 不变量（代码以此为准）：
 * - `source === "ai"` ⇒ `message` 非空且已通过当前规则的确定性规范化；
 * - `source === "heuristic"` ⇒ 必有 `fallback`，`message` 为空串仅出现在 no-diff（无可用上下文）；
 * - `fallback === "api-error"` ⇒ `detail` 为服务端/网络错误的可读摘要（≤200 字）。
 */
export interface CommitMsgResult {
  message: string
  source: "ai" | "heuristic"
  /** 降级原因（source 为 ai 时无值） */
  fallback?: CommitAiFallbackReason
  /** fallback 为 api-error 时的原始错误摘要（UI 拼进提示，便于自查） */
  detail?: string
}

/**
 * 无改动时回填输入框的提交信息：空串（不回填）。
 *
 * 历史实现回填 `chore: update files`，这条消息本身不符合提交规则（无中文描述），
 * 输入框会立刻飘红并禁用提交按钮 —— 用户观感是「生成失败」，实际只是暂存区没内容。
 * 改为空串后由 UI 文案（aiFallbackNoDiff / quickCommitNoChanges）说明原因。
 */
export const NO_DIFF_COMMIT_MESSAGE = ""
