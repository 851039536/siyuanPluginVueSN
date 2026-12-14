// 思源块写入结果的纯函数解析（不依赖 @/api，便于 Node 单测）。
// 面板「应用编辑」与 Agent 写工具共用同一口径：优先 insert 动作，缺失时退回首个操作。

export interface ResdoOperationLike {
  action?: string
  id?: string
}

export interface ResdoResultLike {
  doOperations?: ResdoOperationLike[]
}

/**
 * 从 insert/append 的返回里取出新增块 id（按返回顺序）。
 * 无 id 的项跳过（并发/异常时无法确认落库，由调用方标记 uncertain）。
 */
export function extractInsertedBlockIds(result: ResdoResultLike[] | null | undefined): string[] {
  if (!Array.isArray(result)) return []
  const ids: string[] = []
  for (const item of result) {
    const ops = item?.doOperations
    if (!Array.isArray(ops) || ops.length === 0) continue
    const op = ops.find((entry) => entry?.action === "insert") ?? ops[0]
    const id = typeof op?.id === "string" ? op.id : ""
    if (id && !ids.includes(id)) ids.push(id)
  }
  return ids
}
