// 「本轮 fetch 是否真的改动了 refs」的判定（按远程分桶）
//
// git 用 `<old>..<new> ... -> ...` 行报告 ref 变动（含 `[new branch]` / `[deleted]`），
// 这是调用方决定「要不要重算 ahead/behind」的唯一信号。两个坑必须同时处理：
//   ① 子进程输出是分块到达的，`->` 可能被切在两个 chunk 之间 → 要保留每个远程的尾部字符；
//   ② 多远程 fetch 并行执行，chunk 会交错 → 尾部缓冲必须**按远程各存一份**，
//      共用一个变量会让 A 的 `-` 被 B 的 chunk 顶掉，`updated` 偶发漏报（表现：刷新远程后
//      徽章停在旧值，需要再刷一次）。
// 故拆成按远程分桶的纯函数，RemoteOps 只负责把 chunk 喂进来。

/** 逐远程累计「是否出现过 ref 变动」的追踪器 */
export interface RefUpdateTracker {
  /** 喂入某个远程的 stderr 分块 */
  push: (remoteName: string, chunk: string) => void
  /** 本轮是否有远程真的报告了 ref 变动 */
  readonly updated: boolean
}

export function createRefUpdateTracker(): RefUpdateTracker {
  /** 远程名 → 上一块末字符（`->` 可能被切断） */
  const tails = new Map<string, string>()
  let updated = false

  return {
    push(remoteName, chunk) {
      if (!chunk) return
      const text = (tails.get(remoteName) ?? "") + chunk
      if (text.includes("->")) updated = true
      tails.set(remoteName, text.slice(-1))
    },
    get updated() {
      return updated
    },
  }
}
