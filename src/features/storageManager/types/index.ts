/**
 * 数据管理 - Manager 类
 *
 * 持有插件实例与短期用量缓存；所有用例委托给 `modules/` 下的纯 IO 实现。
 * 导入/还原前强制全量快照，失败即中止。
 */
import type { Plugin } from "siyuan"
import type { StorageOwner } from "@/config/storage"
import type { OperationLogOutcome } from "@/utils/operationLog"
import type {
  BackupResult,
  PluginBackupListItem,
} from "@/utils/settingsBackup"
import { getSlot } from "@/config/storage"
import { reportOperation, runLoggedOperation } from "@/utils/operationLog"
import { formatBytes } from "../utils"
import {
  createFullBackup as createFullBackupOp,
  deleteBackup as deleteBackupOp,
  getBackupDir as getBackupDirOp,
  listBackups as listBackupsOp,
  loadBackupZip,
} from "../modules/backup"
import { createStorageContext, type StorageContext } from "../modules/context"
import { buildInventory } from "../modules/inventory"
import {
  applyPayload,
  blobFromPayload,
  buildModulePayload,
  finalizeReport,
  parseModulePayload,
} from "../modules/moduleTransfer"
import { resetSlot as resetSlotOp } from "../modules/reset"
import type {
  ImportReport,
  SlotActionResult,
  StorageInventory,
} from "./model"

export * from "./model"

const INVENTORY_TTL_MS = 30_000

function emptyReport(error?: string): ImportReport {
  return {
    applied: [],
    skipped: [],
    failed: error ? [{ slotId: "*", error }] : [],
    requiresReload: false,
  }
}

type StorageI18n = Record<string, any>

/** 安全失败说明：只使用本模块既有翻译文案；陌生异常/错误码一律回退通用说明，不写入原始消息 */
function translateStorageError(i18n: StorageI18n, code?: string): string {
  const fallback = typeof i18n.log?.actionFailed === "string" ? i18n.log.actionFailed : ""
  if (!code) return fallback
  const mapped = i18n.errors?.[code]
  return typeof mapped === "string" && mapped ? mapped : fallback
}

/** 导入/还原报告 → 操作日志结果（只记各槽位计数与是否需要重载） */
function reportResultFor(
  i18n: StorageI18n,
  report: ImportReport,
  durationMs: number,
): {
  outcome: OperationLogOutcome
  error?: string
  facts: { label: string, value: string }[]
  durationMs: number
} {
  const outcome: OperationLogOutcome = report.failed.length === 0
    ? "success"
    : report.applied.length > 0 ? "partial" : "failed"
  const firstError = report.failed[0]?.error
  return {
    outcome,
    ...(outcome === "success" ? {} : { error: translateStorageError(i18n, firstError) }),
    facts: [
      { label: i18n.log?.factApplied || "", value: String(report.applied.length) },
      { label: i18n.log?.factFailed || "", value: String(report.failed.length) },
      { label: i18n.log?.factSkipped || "", value: String(report.skipped.length) },
      { label: i18n.log?.factReload || "", value: report.requiresReload ? i18n.log?.yes : i18n.log?.no },
    ],
    durationMs,
  }
}

export class StorageManager {
  private ctx: StorageContext | null = null
  private cache: { at: number, inventory: StorageInventory } | null = null
  private destroyed = false

  constructor(private readonly plugin: Plugin) {}

  private async context(): Promise<StorageContext> {
    if (this.destroyed) throw new Error("destroyed")
    if (!this.ctx) {
      const ctx = await createStorageContext(this.plugin)
      if (!ctx) throw new Error("dataDirUnavailable")
      this.ctx = ctx
    }
    return this.ctx
  }

  private i18n(): StorageI18n {
    return ((this.plugin.i18n as Record<string, unknown> | undefined)?.storageManager ?? {}) as StorageI18n
  }

  /** 存储总览（默认 30s 缓存，force=true 强制重算） */
  async getInventory(force = false): Promise<StorageInventory> {
    const ctx = await this.context()
    if (!force && this.cache && Date.now() - this.cache.at < INVENTORY_TTL_MS) {
      return this.cache.inventory
    }
    const inventory = await buildInventory(ctx)
    this.cache = { at: Date.now(), inventory }
    return inventory
  }

  /** 按模块导出 JSON */
  async exportModule(
    owners: StorageOwner[],
    options: { includeSensitive?: boolean } = {},
  ): Promise<Blob> {
    const i18n = this.i18n()
    // 导出：只记所选模块列表（范围）与槽位数/是否包含敏感项，不记任何槽位内容
    const payload = await runLoggedOperation({
      module: "storageManager",
      action: "backup.exportModule",
      title: i18n.log?.exportModule || "",
      target: owners.join(", "),
      facts: [
        { label: i18n.log?.factModules || "", value: String(owners.length) },
        { label: i18n.log?.factSensitive || "", value: options.includeSensitive ? i18n.log?.yes : i18n.log?.no },
      ],
    }, async () => buildModulePayload(await this.context(), owners, options), {
      classifyResult: result => ({
        facts: [{ label: i18n.log?.factSlots || "", value: String(Object.keys(result.slots).length) }],
      }),
      classifyError: error => ({
        error: translateStorageError(i18n, error instanceof Error ? error.message : undefined),
      }),
    })
    return blobFromPayload(payload)
  }

  /** 按模块导入 JSON（先校验格式，再自动全量快照，最后写回） */
  async importModule(file: File): Promise<ImportReport> {
    const ctx = await this.context()
    const i18n = this.i18n()
    const startedAt = Date.now()
    let text: string
    try {
      text = await file.text()
    } catch {
      return emptyReport("invalidJson")
    }

    const parsed = parseModulePayload(text)
    if ("error" in parsed) {
      return emptyReport(parsed.error)
    }

    const logSpec = {
      module: "storageManager" as const,
      action: "import.module",
      title: i18n.log?.importModule || "",
      target: file.name,
    }
    let backup: BackupResult
    try {
      backup = await createFullBackupOp(ctx)
    } catch {
      reportOperation(logSpec, {
        outcome: "failed",
        error: translateStorageError(i18n, "backupFailed"),
        durationMs: Date.now() - startedAt,
      })
      return emptyReport("backupFailed")
    }

    let report: ImportReport
    try {
      report = await applyPayload(ctx, parsed.payload)
    } catch (error) {
      reportOperation(logSpec, {
        outcome: "failed",
        error: translateStorageError(i18n, error instanceof Error ? error.message : undefined),
        durationMs: Date.now() - startedAt,
      })
      throw error
    }
    report.snapshotPath = backup.filePath
    this.cache = null
    const finalized = finalizeReport(report)
    reportOperation(logSpec, reportResultFor(i18n, finalized, Date.now() - startedAt))
    return finalized
  }

  /** 创建全量备份 */
  async createFullBackup(): Promise<BackupResult> {
    const i18n = this.i18n()
    return runLoggedOperation({
      module: "storageManager",
      action: "backup.create",
      title: i18n.log?.backupCreate || "",
    }, async () => createFullBackupOp(await this.context()), {
      classifyResult: result => ({
        target: result.fileName,
        facts: [
          { label: i18n.log?.factFiles || "", value: String(result.fileCount) },
          { label: i18n.log?.factSize || "", value: formatBytes(result.size) },
        ],
      }),
      classifyError: error => ({
        error: translateStorageError(i18n, error instanceof Error ? error.message : undefined),
      }),
    })
  }

  /** 列出全量备份 */
  async listBackups(): Promise<PluginBackupListItem[]> {
    return listBackupsOp()
  }

  /** 备份目录绝对路径（未就绪时为空串） */
  async getBackupDir(): Promise<string> {
    return getBackupDirOp()
  }

  /** 删除全量备份 */
  async deleteBackup(fileName: string): Promise<boolean> {
    const i18n = this.i18n()
    const startedAt = Date.now()
    const logSpec = {
      module: "storageManager" as const,
      action: "backup.delete",
      title: i18n.log?.deleteBackup || "",
      target: fileName,
    }
    try {
      const ok = await deleteBackupOp(fileName)
      reportOperation(logSpec, {
        outcome: ok ? "success" : "failed",
        ...(ok ? {} : { error: translateStorageError(i18n, "deleteFailed") }),
        durationMs: Date.now() - startedAt,
      })
      return ok
    } catch (error) {
      reportOperation(logSpec, {
        outcome: "failed",
        error: translateStorageError(i18n, error instanceof Error ? error.message : undefined),
        durationMs: Date.now() - startedAt,
      })
      throw error
    }
  }

  /** 从 zip 逻辑还原（先解析校验，再自动全量快照，最后写回） */
  async restoreFromZip(file: File): Promise<ImportReport> {
    const ctx = await this.context()
    const i18n = this.i18n()
    const startedAt = Date.now()
    const { payload, report, fileSource } = await loadBackupZip(file)
    // 文件不是合法备份/不含可还原数据 → 校验失败，动作尚未开始，不记日志
    if (!payload) return report

    const logSpec = {
      module: "storageManager" as const,
      action: "backup.restore",
      title: i18n.log?.restore || "",
      target: file.name,
    }
    let backup: BackupResult
    try {
      backup = await createFullBackupOp(ctx)
    } catch {
      reportOperation(logSpec, {
        outcome: "failed",
        error: translateStorageError(i18n, "backupFailed"),
        durationMs: Date.now() - startedAt,
      })
      return emptyReport("backupFailed")
    }

    let merged: ImportReport
    try {
      merged = await applyPayload(ctx, payload, report, { allowNonExportable: true })
    } catch (error) {
      reportOperation(logSpec, {
        outcome: "failed",
        error: translateStorageError(i18n, error instanceof Error ? error.message : undefined),
        durationMs: Date.now() - startedAt,
      })
      throw error
    }
    // JSON 槽均未写成功（或已回滚）时不继续改动文件槽，避免失败后留下混合状态
    if (fileSource && merged.failed.length === 0) {
      try {
        const restoredFiles = await fileSource.write(ctx)
        if (restoredFiles > 0) merged.applied.push("gitPush.index")
      } catch (error) {
        // 文件槽写失败不回滚已写回的 JSON 槽，但必须在报告里显式失败
        merged.failed.push({
          slotId: "gitPush.index",
          error: error instanceof Error ? error.message : "restoreFailed",
        })
      }
    }
    merged.snapshotPath = backup.filePath
    this.cache = null
    const finalized = finalizeReport(merged)
    reportOperation(logSpec, reportResultFor(i18n, finalized, Date.now() - startedAt))
    return finalized
  }

  /** 清空/恢复单个槽位 */
  async resetSlot(slotId: string): Promise<SlotActionResult> {
    const ctx = await this.context()
    const i18n = this.i18n()
    const startedAt = Date.now()
    const slot = getSlot(slotId)
    const logSpec = {
      module: "storageManager" as const,
      action: "storage.resetSlot",
      title: i18n.log?.resetSlot || "",
      target: slot?.id || slotId,
    }
    let result: SlotActionResult
    try {
      result = await resetSlotOp(ctx, slotId)
    } catch (error) {
      reportOperation(logSpec, {
        outcome: "failed",
        error: translateStorageError(i18n, error instanceof Error ? error.message : undefined),
        durationMs: Date.now() - startedAt,
      })
      throw error
    }
    if (result.ok) this.cache = null
    // 未登记/不允许清空属于前置校验失败（动作尚未开始），不记日志
    if (result.ok || (result.error !== "slotNotRegistered" && result.error !== "notResettable")) {
      reportOperation(logSpec, {
        outcome: result.ok ? "success" : "failed",
        ...(result.ok ? {} : { error: translateStorageError(i18n, result.error) }),
        durationMs: Date.now() - startedAt,
      })
    }
    return result
  }

  destroy(): void {
    this.destroyed = true
    this.ctx = null
    this.cache = null
  }
}
