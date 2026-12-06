// 交互式变基计划（纯逻辑）：把一段线性提交区间与用户选择的动作，编译成按执行顺序排列的
// 重建步骤。执行层（RebaseOps）据此计算 tree 并交给 fast-import；这里不碰 git，便于单测
// 覆盖全部校验与消息合并规则。

/** 单个提交可选的变基动作（与 git rebase -i 的 todo 语义对齐，但 drop 会真正丢弃改动） */
export type RebaseActionKind = "pick" | "reword" | "squash" | "fixup" | "drop"

/** 变基区间内的提交（来自提交日志，newest first；parents 为完整 hash 列表） */
export interface RebaseRangeEntry {
  hash: string
  /** 提交标题（%s）；仅用于展示与兜底，执行时以仓库里的完整消息（%B）为准 */
  message: string
  parents?: string[]
}

/** 用户对单个提交的选择；数组顺序即重建后的提交顺序（oldest first） */
export interface RebaseSelection {
  hash: string
  action: RebaseActionKind
  /** reword 的新提交信息（完整文本，调用方从 %B 预填） */
  message?: string
}

/** 输出提交的消息来源：pick/reword 取本条，squash 追加，fixup 丢弃本条 */
export type RebaseMessageMode = "pick" | "squash" | "fixup"

/** 一条待重建的输出提交（squash/fixup 会把多个来源合并到同一提交） */
export interface RebaseStep {
  /** 来源提交完整 hash（按重放顺序；长度 > 1 表示 squash/fixup 合并） */
  sources: string[]
  /** 与 sources 对齐的消息模式 */
  messageModes: RebaseMessageMode[]
  /** 第一条来源为 reword 时的新消息（完整文本） */
  rewordMessage?: string
}

/** 变基计划：baseHash 为区间最老提交的第一父，steps 为 oldest → newest 的输出顺序 */
export interface RebasePlan {
  baseHash: string
  steps: RebaseStep[]
}

/** 变基区间解析结果（提交保持 newest first，与提交日志同序） */
export interface RebaseRange {
  commits: RebaseRangeEntry[]
  baseHash: string
}

/**
 * 解析并校验线性区间：从日志头部截到 target 为止，要求每一环都是唯一的父子关系。
 *
 * 为什么必须拒绝 merge / 断链：重建时父提交由计划显式指定，多父或断链会让
 * "上一条输出提交" 无法对应到某个确定的原始父，tree 也失去可复用性。
 */
export function resolveRebaseRange(
  entriesNewestFirst: RebaseRangeEntry[],
  targetHash: string,
): RebaseRange {
  const index = entriesNewestFirst.findIndex((e) => e.hash === targetHash)
  if (index < 0) throw new Error("找不到要变基到的提交：请先刷新提交日志，或选择更近的提交")
  const commits = entriesNewestFirst.slice(0, index + 1)
  if (commits.length === 0) throw new Error("变基区间为空")

  const seen = new Set<string>()
  for (let i = 0; i < commits.length; i++) {
    const entry = commits[i]
    if (seen.has(entry.hash)) throw new Error("变基区间包含重复提交，请刷新提交日志后重试")
    seen.add(entry.hash)
    if (!entry.parents || entry.parents.length === 0) {
      throw new Error("不支持对根提交做交互式变基（它没有父提交）")
    }
    if (entry.parents.length > 1) {
      throw new Error("交互式变基只支持线性的提交区间（不能包含合并提交）")
    }
    if (i + 1 < commits.length && entry.parents[0] !== commits[i + 1].hash) {
      throw new Error("交互式变基只支持连续的线性区间，请选择更近的提交")
    }
  }

  const baseHash = commits[commits.length - 1].parents?.[0] ?? ""
  if (!baseHash) throw new Error("无法解析变基区间的基准提交")
  return {
    commits,
    baseHash,
  }
}

/**
 * 编译变基计划。
 *
 * 校验顺序刻意从"区间"到"选择"再到"语义"：区间不合法时用户无法通过调整动作修复，
 * 应直接阻止打开；语义问题（全 drop、首条 squash）则是 UI 可以即时提示的。
 */
export function buildRebasePlan(
  entriesNewestFirst: RebaseRangeEntry[],
  targetHash: string,
  selection: RebaseSelection[],
): RebasePlan {
  const range = resolveRebaseRange(entriesNewestFirst, targetHash)
  const rangeHashes = new Set(range.commits.map((c) => c.hash))
  const selectedHashes = new Set(selection.map((s) => s.hash))
  if (selection.length !== range.commits.length
    || selectedHashes.size !== selection.length
    || selectedHashes.size !== rangeHashes.size
    || [...rangeHashes].some((hash) => !selectedHashes.has(hash))) {
    throw new Error("提交选择与变基区间不一致，请重新打开弹窗")
  }

  const known: RebaseActionKind[] = ["pick", "reword", "squash", "fixup", "drop"]
  for (const item of selection) {
    if (!known.includes(item.action)) throw new Error(`未知的变基动作：${String(item.action)}`)
  }
  if (selection.every((s) => s.action === "drop")) throw new Error("不能丢弃全部提交")
  const first = selection[0]
  if (first.action === "squash" || first.action === "fixup") {
    throw new Error("第一条提交不能合并（没有可合并的前一条提交）")
  }

  const steps: RebaseStep[] = []
  for (const item of selection) {
    if (item.action === "drop") continue
    const last = steps[steps.length - 1]
    if (item.action === "squash" || item.action === "fixup") {
      // 前一条被 drop 时 last 可能是更早的输出提交；语义上仍合并到"当前最后一条输出"，
      // 与 git rebase 的 squash/fixup 指向 todo 中上一条 pick 行为一致。
      if (!last) throw new Error("第一条提交不能合并（没有可合并的前一条提交）")
      last.sources.push(item.hash)
      last.messageModes.push(item.action)
      continue
    }
    if (item.action === "reword" && !(item.message ?? "").trim()) {
      throw new Error("改写提交信息不能为空")
    }
    steps.push({
      sources: [item.hash],
      messageModes: ["pick"],
      rewordMessage: item.action === "reword" ? item.message : undefined,
    })
  }

  return {
    baseHash: range.baseHash,
    steps,
  }
}

/** 归一化提交消息：统一换行、去掉首尾空白（fast-import 会补末尾换行） */
function normalizeMessage(raw: string | undefined): string {
  return (raw ?? "").replace(/\r\n/g, "\n").trim()
}

/**
 * 组合某一步输出提交的最终消息。
 *
 * - pick / reword：取本条消息（reword 用用户输入覆盖第一条）；
 * - squash：把本条消息追加到上一条之后（空行分隔）；
 * - fixup：丢弃本条消息，只保留前面累积的内容。
 *
 * 消息真源是执行时从仓库读取的完整 %B，而不是提交日志里被折叠的 %s。
 */
export function composeStepMessage(step: RebaseStep, fullMessages: Map<string, string>): string {
  const parts: string[] = []
  step.sources.forEach((hash, i) => {
    if (step.messageModes[i] === "fixup") return
    const raw = i === 0 && step.rewordMessage !== undefined
      ? step.rewordMessage
      : fullMessages.get(hash)
    const msg = normalizeMessage(raw)
    if (msg) parts.push(msg)
  })
  return parts.join("\n\n")
}
