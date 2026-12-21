// gitPush 严格保存：把 TypedStorage 的布尔契约收敛为抛错契约（仅本 feature 内使用）。
//
// 为什么不改共享层 TypedStorage.save 的签名：
// `src/utils/typedStorage.ts` 被全插件约 30 个 feature 共用，多处以
// `const ok = await slot.save(...)` 消费布尔返回值（s3、passwordVault、statusBar 等），
// 改签名会波及 gitPush 之外的全部消费方。本文件只在 gitPush 内部提供
// 「失败抛错、禁止静默吞错」的严格入口，共享层保持原布尔契约不变。
//
// 与桌面端实现的关系：桌面端直接把 TypedStorage.save 改为抛错（宿主仅 gitPush 一个消费方）；
// 插件侧共享层不可动，故在此收敛等价语义，最终对外行为一致（失败必抛错）。
import type { TypedStorage } from "@/utils/typedStorage"

/**
 * 严格保存：底层 save 返回 false（PluginStorage 吞异常只打日志）时抛错。
 * @param slot 目标存储槽
 * @param data 要保存的数据
 * @param keyForError 失败信息里标注的槽位标识（缺省取槽的内部 key 不可达，故由调用方传入可读名）
 */
export async function saveStrict<T>(slot: TypedStorage<T>, data: T, keyForError: string): Promise<void> {
  const ok = await slot.save(data)
  if (!ok) throw new Error(`保存存储失败：${keyForError}`)
}
