/**
 * S3 连接配置的共享读写（共享层）
 *
 * 背景：`s3-backup-config` 里的 Access Key / Secret Key 以 `enc:` 密文落盘，
 * 「槽 → 解密 / 加密 → 槽」这段样板原先在 s3Backup、s3FileManager 内各写了一份；
 * 密码箱的云端备份是第三个只读消费方，故统一提在这里。
 *
 * 两种入口：
 * - `loadS3Config(slot)` / `saveS3Config(slot, config)`：调用方已有 TypedStorage 槽（s3Backup、s3FileManager）
 * - `loadS3ConfigFromSlot(plugin, key)` / `saveS3ConfigToSlot(plugin, key)`：调用方只有 plugin（密码箱）
 *
 * ⚠️ 安全边界：解密用的是 `settingsCrypto`（密钥材料内置），只防「偶然翻到文件」，
 * 不防「拿到插件数据目录的人」。不要把这里当成凭证保险箱，见 passwordVault/README.md。
 */
import type { Plugin } from "siyuan"
import type { S3Config } from "./types"
import { S3_BACKUP_CONFIG_KEY } from "./types"
import { PluginStorage } from "@/utils/pluginStorage"
import { decryptSetting, encryptSettingStrict } from "@/utils/settingsCrypto"
import { TypedStorage } from "@/utils/typedStorage"

/** 创建指向某个 S3 配置槽的 TypedStorage（key 由调用方决定，便于 s3FileManager 用自己的槽） */
export function createS3ConfigSlot(plugin: Plugin, key: string = S3_BACKUP_CONFIG_KEY): TypedStorage<S3Config> {
  return new TypedStorage<S3Config>(new PluginStorage(plugin), key)
}

/**
 * 从槽读取并解密 S3 配置；槽为空返回 null。
 * 解密失败时 `decryptSetting` 会原样返回旧值（向后兼容历史未加密数据）。
 */
export async function loadS3Config(slot: TypedStorage<S3Config>): Promise<S3Config | null> {
  const saved = await slot.load()
  if (!saved) {
    return null
  }
  return {
    ...saved,
    accessKey: await decryptSetting(saved.accessKey ?? ""),
    secretKey: await decryptSetting(saved.secretKey ?? ""),
  }
}

/**
 * 加密并写回 S3 配置（严格加密：失败即抛，绝不静默回退明文）。
 * @returns 是否写入成功（PluginStorage.save 会吞异常并返回 false）
 */
export async function saveS3Config(slot: TypedStorage<S3Config>, config: S3Config): Promise<boolean> {
  const encrypted: S3Config = {
    ...config,
    accessKey: await encryptSettingStrict(config.accessKey),
    secretKey: await encryptSettingStrict(config.secretKey),
  }
  return slot.save(encrypted)
}

/** 便捷入口：按插件 + 槽 key 读取解密（缺省读 s3Backup 写入的共享槽） */
export async function loadS3ConfigFromSlot(
  plugin: Plugin,
  key: string = S3_BACKUP_CONFIG_KEY,
): Promise<S3Config | null> {
  return loadS3Config(createS3ConfigSlot(plugin, key))
}

/** 便捷入口：按插件 + 槽 key 加密写回 */
export async function saveS3ConfigToSlot(
  plugin: Plugin,
  config: S3Config,
  key: string = S3_BACKUP_CONFIG_KEY,
): Promise<boolean> {
  return saveS3Config(createS3ConfigSlot(plugin, key), config)
}

/**
 * 配置是否「可用于发起请求」。
 * 比「endpoint 非空即算已配置」更严：缺桶名或凭证时请求必然失败，提前判定可给出明确文案。
 */
export function isS3ConfigUsable(config: S3Config | null | undefined): boolean {
  return Boolean(config && config.endpoint && config.bucket && config.accessKey && config.secretKey)
}
