/**
 * 数据管理 - 全量备份 / 逻辑还原
 *
 * 全量备份复用 `@/utils/settingsBackup`（整目录 zip，不持有运行期文件句柄）。
 * 运行中还原只做逻辑写回：JSON 槽按 key 写回，`git-push-index` 文件槽整目录替换。
 * 旧版备份中的 `plugin.db` 会被忽略（插件已移除 SQLite）。
 */
import JSZip from "jszip"
import { FILE_SLOTS, JSON_SLOTS } from "@/config/storage"
import type {
  BackupResult,
  PluginBackupListItem,
} from "@/utils/settingsBackup"
import {
  backupPluginData,
  deletePluginBackup,
  listPluginBackups,
} from "@/utils/settingsBackup"
import { getNodeFsPathOs } from "@/utils/nodeModules"
import { readWorkspaceDir } from "@/utils/workspaceDir"
import type {
  ImportReport,
  ModuleExportPayload,
} from "../types/model"
import type { StorageContext } from "./context"
import {
  isRestorableFilePath,
  MAX_BACKUP_ZIP_BYTES,
  normalizeZipPath,
  RESTORABLE_FILE_PREFIX,
  restoreLimitError,
} from "./restorePath"

async function getWorkspaceRoot(): Promise<string> {
  return readWorkspaceDir()
}

/** 全量备份插件数据目录 */
export async function createFullBackup(ctx: StorageContext): Promise<BackupResult> {
  const root = await getWorkspaceRoot()
  if (!root) throw new Error("workspaceUnresolved")
  return backupPluginData(ctx.plugin, root)
}

/** 列出已有插件整目录备份 */
export async function listBackups(): Promise<PluginBackupListItem[]> {
  const root = await getWorkspaceRoot()
  return root ? listPluginBackups(root) : []
}

/** 备份目录绝对路径（`<workspace>/data-backup`）；未就绪时为空串 */
export async function getBackupDir(): Promise<string> {
  const root = await getWorkspaceRoot()
  const node = getNodeFsPathOs()
  return root && node ? node.path.join(root, "data-backup") : ""
}

/** 删除一个备份 */
export async function deleteBackup(fileName: string): Promise<boolean> {
  const root = await getWorkspaceRoot()
  return root ? deletePluginBackup(root, fileName) : false
}

/**
 * 声明未压缩体积（JSZip 内部字段，仅用于解压前提前拒绝超大条目；
 * 取不到时返回 0，仍会在解压后按实际字节数复检）。
 */
function declaredEntrySize(entry: JSZip.JSZipObject): number {
  const data = (entry as unknown as { _data?: { uncompressedSize?: unknown } })._data
  return typeof data?.uncompressedSize === "number" ? data.uncompressedSize : 0
}

/** 还原可还原的文件槽（仅 git-push-index；带 zip-slip 与体积上限防护） */
async function restoreFileSlots(ctx: StorageContext, zip: JSZip): Promise<number> {
  const entries = Object.entries(zip.files).filter(([rawRel, entry]) =>
    !entry.dir && isRestorableFilePath(rawRel))
  if (!entries.length) return 0

  const countError = restoreLimitError(entries.length, 0)
  if (countError) throw new Error(countError)

  // 先把所有条目解压到内存并核对总大小：任何读取/超限失败都发生在改动磁盘之前
  let totalBytes = 0
  const files: Array<{ rel: string, data: Uint8Array }> = []
  for (const [rawRel, entry] of entries) {
    const declared = declaredEntrySize(entry)
    totalBytes += declared
    const exceeded = restoreLimitError(0, totalBytes)
    if (exceeded) throw new Error(exceeded)
    const data = await entry.async("nodebuffer") as Uint8Array
    // 以实际解压大小修正累计值（声明值可能不准确）
    totalBytes += data.length - declared
    const actualExceeded = restoreLimitError(0, totalBytes)
    if (actualExceeded) throw new Error(actualExceeded)
    files.push({ rel: normalizeZipPath(rawRel), data })
  }

  // 先在临时目录写完所有文件，再进行目录切换：写入失败时原目录保持不变
  const suffix = Date.now().toString(36)
  const targetDir = ctx.path.join(ctx.dataDir, "git-push-index")
  const tempDir = ctx.path.join(ctx.dataDir, `git-push-index.__restore_tmp_${suffix}`)
  const oldDir = ctx.path.join(ctx.dataDir, `git-push-index.__restore_old_${suffix}`)
  ctx.fs.mkdirSync(tempDir, { recursive: true })
  try {
    for (const file of files) {
      const target = ctx.path.join(tempDir, file.rel.slice(RESTORABLE_FILE_PREFIX.length))
      ctx.fs.mkdirSync(ctx.path.dirname(target), { recursive: true })
      ctx.fs.writeFileSync(target, file.data)
    }
  } catch (error) {
    ctx.fs.rmSync(tempDir, { recursive: true, force: true })
    throw error
  }

  // 整目录替换：旧目录先改名保留，新目录就位后再删除；切换失败则还原旧目录
  const hadOld = ctx.fs.existsSync(targetDir)
  if (hadOld) ctx.fs.renameSync(targetDir, oldDir)
  try {
    ctx.fs.renameSync(tempDir, targetDir)
  } catch (error) {
    if (hadOld) ctx.fs.renameSync(oldDir, targetDir)
    ctx.fs.rmSync(tempDir, { recursive: true, force: true })
    throw error
  }
  if (hadOld) ctx.fs.rmSync(oldDir, { recursive: true, force: true })
  return files.length
}

/** 可还原文件槽的写回句柄：等全量快照完成后再执行，避免快照失败时已改动文件 */
export interface RestorableFileSource {
  write: (ctx: StorageContext) => Promise<number>
}

/**
 * 读取上传的 zip 备份并解析为载荷（只读，不落盘）。
 *
 * 调用方先校验本步骤，再创建全量快照，最后调用 `applyPayload()` 与 `fileSource.write()`。
 */
export async function loadBackupZip(
  file: File,
): Promise<{ payload: ModuleExportPayload | null, report: ImportReport, fileSource: RestorableFileSource | null }> {
  const report: ImportReport = {
    applied: [],
    skipped: [],
    failed: [],
    requiresReload: false,
  }

  if (file.size > MAX_BACKUP_ZIP_BYTES) {
    report.failed.push({ slotId: "*", error: "backupTooLarge" })
    return { payload: null, report, fileSource: null }
  }

  let zip: JSZip
  try {
    zip = await JSZip.loadAsync(await file.arrayBuffer())
  } catch {
    report.failed.push({ slotId: "*", error: "invalidZip" })
    return { payload: null, report, fileSource: null }
  }

  const payload: ModuleExportPayload = {
    version: 1,
    exportedAt: Date.now(),
    owners: [],
    slots: {},
  }

  for (const slot of JSON_SLOTS) {
    if (!slot.restorable) continue
    const entry = zip.file(slot.key)
    if (!entry) continue
    try {
      // 备份是插件数据目录的原样打包，不能假定每个槽都是 JSON：
      // SiYuan saveData 对字符串值原样落盘（如 `xsmall` / `head`），强制 JSON.parse
      // 会把这类槽误判为损坏，导致整份备份「还原失败」。按原始文本读入，
      // 写回时 saveData 同样原样落盘，字节一致。
      payload.slots[slot.key] = await entry.async("string")
    } catch {
      report.failed.push({ slotId: slot.id, error: "readFailed" })
    }
  }

  // 旧备份可能含 plugin.db：插件已移除 SQLite，明确跳过而不是静默解压
  if (zip.file("plugin.db") || zip.file("plugin.db-wal") || zip.file("plugin.db-shm")) {
    report.skipped.push({ slotId: "core.pluginDb", reason: "sqliteRemoved" })
  }

  // 备份里存在但运行期不可还原的文件槽（封面图、BFG 二进制等）：逐项报告，
  // 由界面提示需禁用插件后手动整目录还原，不再静默忽略
  const zipKeys = Object.keys(zip.files).map((rel) => normalizeZipPath(rel))
  for (const slot of FILE_SLOTS) {
    if (slot.restorable) continue
    const present = zipKeys.some((rel) =>
      rel === slot.key || rel.startsWith(`${slot.key}/`))
    if (present) {
      report.skipped.push({ slotId: slot.id, reason: "manualRestoreRequired" })
    }
  }

  const hasData = Object.keys(payload.slots).length > 0
  const hasFiles = Object.keys(zip.files).some((rel) =>
    zip.files[rel]?.dir !== true && isRestorableFilePath(rel))
  if (!hasData && !hasFiles) {
    // 常见误选：把「整工作区备份 data-*.zip」当成插件备份上传
    report.failed.push({ slotId: "*", error: "noRestorableData" })
    return { payload: null, report, fileSource: null }
  }

  return {
    payload,
    report,
    fileSource: {
      write: (targetCtx: StorageContext) => restoreFileSlots(targetCtx, zip),
    },
  }
}
