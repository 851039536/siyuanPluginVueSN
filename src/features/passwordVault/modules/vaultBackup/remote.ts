/**
 * 密码箱云端备份 — S3 读写封装
 *
 * 只做「列举 / 上传 / 读取 / 删除」，不涉及加解密与业务状态；
 * S3Client 由调用方注入，便于单测替换。
 */
import type {
  S3Config,
  S3FileInfo,
} from "@/utils/s3/types"
import type { S3Client } from "@/utils/s3/s3Client"
import type { VaultSnapshotListItem } from "./types"
import { joinS3KeyPath } from "@/utils/s3/keys"
import {
  parseSnapshotTimestamp,
  snapshotBaseName,
  VAULT_S3_SUB_DIR,
} from "../../utils/backupCodec"

/** 列举前缀：`{prefix}/password-vault/` */
export function vaultListPrefix(config: S3Config): string {
  const base = joinS3KeyPath(config.prefix, VAULT_S3_SUB_DIR)
  return `${base}/`
}

/** 构造对象 key */
export function vaultSnapshotKey(config: S3Config, fileName: string): string {
  return joinS3KeyPath(config.prefix, VAULT_S3_SUB_DIR, fileName)
}

/** 判断对象是否属于本功能的快照（过滤目录占位与无关对象） */
export function isVaultSnapshotObject(file: S3FileInfo, prefix: string): boolean {
  return file.key.startsWith(prefix)
    && !file.key.endsWith("/")
    && file.size > 0
    && snapshotBaseName(file.key).startsWith("vault-")
}

/** 列举云端快照（按文件名时间倒序；无法解析时间的排在最后） */
export async function listVaultSnapshots(
  client: S3Client,
  config: S3Config,
  deviceId: string,
): Promise<VaultSnapshotListItem[]> {
  const prefix = vaultListPrefix(config)
  const files = await client.list(prefix, { failOnIncomplete: true })
  return files
    .filter((file) => isVaultSnapshotObject(file, prefix))
    .map((file) => {
      const name = snapshotBaseName(file.key)
      return {
        key: file.key,
        name,
        size: file.size,
        lastModified: file.lastModified,
        timestamp: parseSnapshotTimestamp(name),
        isCurrentDevice: Boolean(deviceId) && name.includes(`-${deviceId}.json`),
      }
    })
    .sort((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0))
}

/** 读取快照文本（对象不存在返回 null） */
export function readVaultSnapshotText(client: S3Client, key: string): Promise<string | null> {
  return client.getObjectText(key)
}

/** 上传快照文本（UTF-8；密码箱快照很小，整包内存上传足够） */
export async function uploadVaultSnapshotText(
  client: S3Client,
  config: S3Config,
  fileName: string,
  text: string,
): Promise<{ key: string, size: number }> {
  const body = Buffer.from(text, "utf-8")
  const key = vaultSnapshotKey(config, fileName)
  await client.uploadBuffer(body, key)
  return {
    key,
    size: body.byteLength,
  }
}

/** 删除快照 */
export async function deleteVaultSnapshot(client: S3Client, key: string): Promise<void> {
  await client.delete(key)
}
