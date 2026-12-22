/**
 * 密码箱云端备份 — 编排层
 *
 * 职责：把「会话数据 → 加密信封 → S3 对象」和反向的「S3 对象 → 明文载荷 → 落盘还原」串起来。
 * 复用既有能力，不另造轮子：
 * - S3 连接配置：`@/utils/s3/configStore`（只读复用 s3Backup 写入的共享槽）
 * - 客户端：`@/utils/s3/s3Client`
 * - 还原前本地全量备份：`@/utils/settingsBackup.backupPluginData`（storageManager 同款）
 *
 * 所有失败都以 `VaultBackupError` 的错误码抛出；文案由 UI 层按 i18n 组装。
 */
import type { Plugin } from "siyuan"
import type { S3Config } from "@/utils/s3/types"
import type { VaultBackupPayload } from "../../utils/backupCodec"
import type {
  VaultBackupOutcome,
  VaultRestoreOutcome,
  VaultRestorePreview,
  VaultSnapshotListItem,
} from "./types"
import { S3Client } from "@/utils/s3/s3Client"
import { getHostname } from "@/utils/s3/concurrency"
import { isS3ConfigUsable } from "@/utils/s3/configStore"
import { getS3ConnectionStore } from "@/utils/s3/connectionStore"
import {
  findSelectedS3Profile,
  toS3RuntimeConfig,
} from "@/utils/s3/connections"
import { triggerBlobDownload } from "@/utils/domUtils"
import { getNodeModules } from "@/utils/nodeModules"
import { backupPluginData } from "@/utils/settingsBackup"
import { summarizeS3ErrorText } from "@/utils/s3/errorText"
import { getErrorMessage } from "@/utils/stringUtils"
import { readWorkspaceDir } from "@/utils/workspaceDir"
import {
  backupKey,
  backupSettings,
  collectVaultSnapshotInput,
  applyVaultRestore,
  getVaultBackupSalt,
  isLoggedIn,
  requireStorage,
} from "../../composables/usePasswordVaultData"
import {
  buildSnapshotFileName,
  buildVaultPayload,
  computePayloadHash,
  openVaultEnvelope,
  parseEnvelope,
  sealVaultPayload,
  selectSnapshotsToPrune,
  serializeEnvelope,
  SNAPSHOT_KDF_ITERATIONS,
  VaultBackupError,
} from "../../utils/backupCodec"
import {
  deleteVaultSnapshot,
  listVaultSnapshots,
  readVaultSnapshotText,
  uploadVaultSnapshotText,
} from "./remote"

// ============================================================
// 上下文
// ============================================================

interface VaultS3Context {
  config: S3Config
  client: S3Client
}

/** 取 S3 上下文（桌面端 + 已配置）；不满足时抛带错误码的异常 */
export async function getVaultS3Context(plugin: Plugin): Promise<VaultS3Context> {
  if (!getNodeModules()) {
    throw new VaultBackupError("desktopOnly")
  }
  const store = getS3ConnectionStore(plugin)
  await store.initialize()
  const scope = await requireStorage().backupSettings.loadOrDefault()
  const profile = findSelectedS3Profile(store.getProfiles(), {
    profileId: scope.s3ProfileId,
    prefix: scope.s3RootPrefix,
    uploadTimeoutSec: scope.s3UploadTimeoutSec,
  })
  if (!profile || !isS3ConfigUsable(profile)) {
    throw new VaultBackupError("notConfigured")
  }
  const config = toS3RuntimeConfig(profile, {
    profileId: profile.id,
    prefix: scope.s3RootPrefix,
    uploadTimeoutSec: scope.s3UploadTimeoutSec,
  })
  return {
    config,
    client: new S3Client(config),
  }
}

/** 确保本机设备标识存在（写进快照文件名，用于按设备修剪） */
export async function ensureDeviceId(): Promise<string> {
  const storage = requireStorage()
  const state = await storage.backupState.loadOrDefault()
  if (state.deviceId) {
    return state.deviceId
  }
  // 8 位随机十六进制：不用 randomUUID（其安全上下文要求比 getRandomValues 严格）
  const bytes = crypto.getRandomValues(new Uint8Array(4))
  const deviceId = Array.from(bytes)
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("")
  await storage.backupState.save({
    ...state,
    deviceId,
  })
  return deviceId
}

// ============================================================
// 备份
// ============================================================

/** 记录备份失败原因（供面板展示；不阻塞主流程） */
async function recordError(message: string): Promise<void> {
  try {
    const storage = requireStorage()
    const state = await storage.backupState.loadOrDefault()
    await storage.backupState.save({
      ...state,
      lastError: message,
    })
  } catch (err) {
    console.warn("[密码箱] 记录备份错误失败:", getErrorMessage(err))
  }
}

/** 按保留份数修剪本设备旧快照（列举/删除失败只告警，不影响备份成功） */
async function pruneSnapshots(
  context: VaultS3Context,
  deviceId: string,
): Promise<void> {
  const keepCount = backupSettings.value.keepSnapshotCount
  if (!(keepCount > 0)) {
    return
  }
  let keys: string[]
  try {
    const list = await listVaultSnapshots(context.client, context.config, deviceId)
    keys = list.map((item) => item.key)
  } catch (err) {
    console.warn("[密码箱] 列举快照失败，跳过修剪:", getErrorMessage(err))
    return
  }
  for (const key of selectSnapshotsToPrune(keys, deviceId, keepCount)) {
    try {
      await deleteVaultSnapshot(context.client, key)
    } catch (err) {
      console.warn(`[密码箱] 删除旧快照失败: ${key}`, getErrorMessage(err))
    }
  }
}

/**
 * 执行一次云端备份。
 *
 * @param options.force 忽略「内容未变化」去重（手动备份按钮用）
 */
export async function performVaultBackup(
  plugin: Plugin,
  options: { force?: boolean } = {},
): Promise<VaultBackupOutcome> {
  const key = backupKey.value
  if (!isLoggedIn.value || !key) {
    throw new VaultBackupError("locked")
  }

  const input = await collectVaultSnapshotInput()
  if (!input) {
    throw new VaultBackupError("locked")
  }

  const payload = buildVaultPayload({
    ...input,
    hostname: getHostname(),
  })
  const payloadHash = await computePayloadHash(payload)

  const storage = requireStorage()
  const state = await storage.backupState.loadOrDefault()
  const deviceId = state.deviceId || await ensureDeviceId()

  if (!options.force && state.lastUploadedHash === payloadHash && state.lastUploadedKey) {
    return {
      skipped: true,
      fileName: "",
      key: state.lastUploadedKey,
      size: 0,
      createdAt: state.lastUploadedAt,
    }
  }

  try {
    const salt = await getVaultBackupSalt()
    const envelope = await sealVaultPayload({
      payload,
      key,
      saltBase64: salt,
      deviceId,
      iterations: SNAPSHOT_KDF_ITERATIONS,
    })
    const fileName = buildSnapshotFileName(payload.createdAt, deviceId)
    const context = await getVaultS3Context(plugin)
    const uploaded = await uploadVaultSnapshotText(
      context.client,
      context.config,
      fileName,
      serializeEnvelope(envelope),
    )

    await storage.backupState.save({
      ...state,
      deviceId,
      lastUploadedHash: payloadHash,
      lastUploadedKey: uploaded.key,
      lastUploadedAt: payload.createdAt,
      lastError: "",
    })
    await pruneSnapshots(context, deviceId)

    return {
      skipped: false,
      fileName,
      key: uploaded.key,
      size: uploaded.size,
      createdAt: payload.createdAt,
    }
  } catch (err) {
    await recordError(summarizeS3ErrorText(getErrorMessage(err)))
    throw err
  }
}

/** 导出加密快照到本地文件（离线备份；不需要 S3 配置） */
export async function exportVaultSnapshotToFile(): Promise<string> {
  const key = backupKey.value
  if (!isLoggedIn.value || !key) {
    throw new VaultBackupError("locked")
  }
  const input = await collectVaultSnapshotInput()
  if (!input) {
    throw new VaultBackupError("locked")
  }
  const deviceId = await ensureDeviceId()
  const payload = buildVaultPayload({
    ...input,
    hostname: getHostname(),
  })
  const salt = await getVaultBackupSalt()
  const envelope = await sealVaultPayload({
    payload,
    key,
    saltBase64: salt,
    deviceId,
    iterations: SNAPSHOT_KDF_ITERATIONS,
  })
  const fileName = buildSnapshotFileName(payload.createdAt, deviceId)
  triggerBlobDownload(
    new Blob([serializeEnvelope(envelope)], { type: "application/json" }),
    fileName,
  )
  return fileName
}

// ============================================================
// 列举 / 删除
// ============================================================

/** 列举云端快照 */
export async function listCloudSnapshots(plugin: Plugin): Promise<VaultSnapshotListItem[]> {
  const context = await getVaultS3Context(plugin)
  const deviceId = await ensureDeviceId()
  return listVaultSnapshots(context.client, context.config, deviceId)
}

/** 删除一个云端快照（仅删除选中的那一个） */
export async function deleteCloudSnapshot(plugin: Plugin, key: string): Promise<void> {
  const context = await getVaultS3Context(plugin)
  await deleteVaultSnapshot(context.client, key)
}

/** 读取云端快照文本 */
export async function fetchCloudSnapshotText(plugin: Plugin, key: string): Promise<string> {
  const context = await getVaultS3Context(plugin)
  const text = await readVaultSnapshotText(context.client, key)
  if (text === null) {
    throw new VaultBackupError("noSnapshots", key)
  }
  return text
}

// ============================================================
// 还原
// ============================================================

/** 由载荷构造还原摘要 */
export function buildRestorePreview(
  payload: VaultBackupPayload,
  fileName: string,
  deviceId: string,
): VaultRestorePreview {
  return {
    fileName,
    createdAt: payload.createdAt,
    deviceId,
    hostname: payload.hostname ?? "",
    entryCount: payload.vault.entries.length,
    categoryCount: payload.vault.categories.length,
  }
}

export interface OpenedVaultSnapshot {
  payload: VaultBackupPayload
  preview: VaultRestorePreview
}

/**
 * 解密并校验一份快照（不改动任何数据）。
 * UI 先展示摘要并二次确认，确认后才调用 `restoreVault`。
 */
export async function openVaultSnapshot(
  text: string,
  password: string,
  fileName: string,
): Promise<OpenedVaultSnapshot> {
  const envelope = parseEnvelope(text)
  const payload = await openVaultEnvelope(envelope, password)
  return {
    payload,
    preview: buildRestorePreview(payload, fileName, envelope.deviceId),
  }
}

/**
 * 覆盖式还原（调用前必须已由 `openVaultSnapshot` 解密并确认）。
 *
 * 契约（docs/参考/persistence.md §6.2）：还原前必须先做一次本地全量备份，失败即中止。
 */
export async function restoreVault(
  plugin: Plugin,
  payload: VaultBackupPayload,
  password: string,
  fileName: string,
): Promise<VaultRestoreOutcome> {
  const workspaceRoot = await readWorkspaceDir()
  if (!workspaceRoot) {
    throw new VaultBackupError("localBackupFailed", "workspaceUnresolved")
  }

  let localBackup
  try {
    localBackup = await backupPluginData(plugin, workspaceRoot)
  } catch (err) {
    throw new VaultBackupError("localBackupFailed", getErrorMessage(err))
  }

  await applyVaultRestore(payload, password)

  return {
    preview: buildRestorePreview(payload, fileName, await ensureDeviceId()),
    localBackupPath: localBackup.filePath,
  }
}
