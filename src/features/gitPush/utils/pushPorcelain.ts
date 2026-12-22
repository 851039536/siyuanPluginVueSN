// `git push --porcelain` 的逐 ref 结果解析。
//
// 推送成功就是远端已接受该 ref，不需要再发一轮 ls-remote 校验；只有被拒时才据逐 ref
// 状态决定是否提示同步。解析器同时把机器行从用户可见 stdout 中剔除，避免状态符号泄漏到输出面板。

/** 远端拒绝一个 ref 的原因分类（只认 git 的 porcelain 摘要，不猜本地化错误文本） */
export type PushRejectionKind = "nonFastForward" | "staleInfo" | "other"

/** 单个被拒 ref；retryable 由调用方拿到当前分支后标注 */
export interface PushRejectedRef {
  ref: string
  kind: PushRejectionKind
  summary: string
  retryable?: boolean
}

export interface ParsedPushPorcelain {
  /** 剔除机器状态行与 To/Done 外壳后，可展示给用户的 stdout */
  stdout: string
  rejected: PushRejectedRef[]
}

function classifyRejection(summary: string): PushRejectionKind {
  const text = summary.toLowerCase()
  if (text.includes("stale info")) return "staleInfo"
  if (text.includes("non-fast-forward") || text.includes("fetch first")) return "nonFastForward"
  return "other"
}

/**
 * 解析 porcelain 输出。
 *
 * 状态行形如 `<flag>\t<from>:<to>\t<summary>`；`!` 是远端拒绝。未知行保留为人类输出，
 * 但 To/Done 是 porcelain 模式额外打印的外壳，过去不在 stdout 中，不应改变摘要展示。
 */
export function parsePushPorcelain(raw: string): ParsedPushPorcelain {
  const rejected: PushRejectedRef[] = []
  const human: string[] = []
  for (const line of raw.split(/\r?\n/)) {
    if (!line) continue
    const match = /^([ +\-=!*])\t([^\t]+)\t(.*)$/.exec(line)
    if (!match) {
      if (line === "Done" || line.startsWith("To ")) continue
      human.push(line)
      continue
    }
    const [, flag, refs, summary] = match
    if (flag !== "!") continue
    const parts = refs.split(":")
    const ref = parts.length > 1 ? parts[1] : parts[0]
    rejected.push({ ref, kind: classifyRejection(summary), summary })
  }
  return { stdout: human.join("\n"), rejected }
}
