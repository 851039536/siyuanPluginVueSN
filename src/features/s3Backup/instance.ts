/**
 * S3Backup 模块级单例持有
 *
 * 集中存放唯一实例引用与访问器，断开 index.ts（类定义）与 index.vue/各 composable
 * （实例消费）之间的循环依赖；实例生命周期仍由 registerS3Backup/destroy 管理。
 * 另提供共用的存储持久化辅助，消除面板与编排层的重复实现。
 */
import type { S3Backup } from "./index"
import type { PersistFn } from "./types"

let s3BackupInstance: S3Backup | null = null

/** 获取当前 S3Backup 实例（供 Vue 面板与 composable 查询状态/复用存储） */
export function getS3BackupInstance(): S3Backup | null {
  return s3BackupInstance
}

/** 设置当前 S3Backup 实例（仅由 registerS3Backup 注册与 destroy 清理调用） */
export function setS3BackupInstance(instance: S3Backup | null): void {
  s3BackupInstance = instance
}

/**
 * 持久化辅助：统一「获取实例 → 存储槽 save」样板。
 * 供 useBackupOrchestrator（备份历史/上传来源映射）等既有调用方共用。
 *
 * 语义保持：实例不存在时静默跳过，且不判定 save 回调的返回值
 * （save 返回 false 也视为完成）。依赖该宽松语义的流程不要改用它。
 */
export const persistS3BackupStorage: PersistFn = async (save) => {
  const instance = getS3BackupInstance()
  if (instance) {
    await save(instance.getStorage())
  }
}

/**
 * 严格持久化辅助：要求确认落盘成功，仅注入 useBackupRecords 的日志/校验值 composable。
 * - 实例不存在 → 抛错（调用方必须感知「没有可写入的存储」，不能当成功）；
 * - save 回调返回 false → 抛错；
 * - save 返回 true 或非 false（含 undefined）→ 正常返回；save 自身抛错则原样传播。
 * 与 persistS3BackupStorage 的宽松语义分离，避免影响备份历史/上传来源映射的既有判定。
 */
export const persistS3BackupStorageStrict: PersistFn = async (save) => {
  const instance = getS3BackupInstance()
  if (!instance) {
    throw new Error("s3 backup instance not initialized")
  }
  const saved = await save(instance.getStorage())
  if (saved === false) {
    throw new Error("s3 backup storage save failed")
  }
}
