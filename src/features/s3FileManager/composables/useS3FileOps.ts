/**
 * S3 文件管理器文件操作 composable
 *
 * 新建文件夹、重命名、复制、移动（复制全部成功后才删除源）、递归删除。
 * 每个操作统一 try/catch → 记录日志 → 失效受影响目录缓存，并按需原位刷新当前目录。
 */
import { ref } from "vue"
import { showMessage } from "siyuan"
import type { S3Client } from "@/utils/s3/s3Client"
import { copyObject, createFolder } from "@/utils/s3/s3ObjectOps"
import {
  deleteObjectsBatch,
  DeleteObjectsUnsupportedError,
  isDeleteObjectsUnsupported,
} from "@/utils/s3/s3BatchOps"
import { isRetryableError, runWithConcurrency, runWithRetries, runWithRetriesOrThrow } from "@/utils/s3/concurrency"
import { MAX_DELETE_OBJECTS_KEYS } from "@/utils/s3/s3Protocol"
import { summarizeS3ErrorText } from "@/utils/s3/errorText"
import { getErrorMessage } from "@/utils/stringUtils"
import type {
  OperationLogFact,
  OperationLogOutcome,
  OperationLogSpec,
} from "@/utils/operationLog"
import { reportOperation } from "@/utils/operationLog"
import type { FileOpLog, FileOpType, S3Entry, S3FileManagerI18n } from "../types"
import { FILE_OP_CONCURRENCY } from "../types"
import { buildFailDetail, joinPrefix, parentPrefix } from "../utils"

/** 复制任务对：源 key → 目标 key */
interface CopyPair {
  src: string
  dest: string
}

/** 操作日志收尾数据：由各操作在业务结束时写入，未写入时按成功/抛出异常兜底 */
interface OpLogHint {
  outcome: OperationLogOutcome
  facts?: OperationLogFact[]
  target?: string
  error?: string
}

export function useS3FileOps(deps: {
  requireClient: () => S3Client
  i18n: S3FileManagerI18n
  addLog: (entry: Omit<FileOpLog, "id" | "time" | "hostname">) => void
  /** 写操作完成后回调：仅失效受影响前缀，并在当前目录受影响时刷新 */
  afterMutation: (affectedPrefixes?: string[]) => Promise<void>
  /** 其他长任务是否进行中（如上传/下载），冲突时拒绝启动本操作 */
  isTransferring: () => boolean
}) {
  const { i18n } = deps

  /** 是否有文件操作进行中（工具栏/菜单禁用依据） */
  const opBusy = ref(false)
  /** 批量操作进度（null 表示无进行中操作） */
  const opProgress = ref<{ label: string; done: number; total: number } | null>(null)
  /** 最近一次文件操作失败的短摘要（供面板内提示条展示，不写控制台） */
  const opError = ref("")

  // ========== 内部工具 ==========

  /** 收集条目涉及的全部对象 key（文件夹递归列举，含占位对象） */
  async function collectKeys(entry: S3Entry): Promise<string[]> {
    if (!entry.isFolder) { return [entry.key] }
    const client = deps.requireClient()
    const all = await client.list(entry.key, { failOnIncomplete: true })
    const keys = all.map((f) => f.key)
    // 文件夹占位对象可能不在列举结果中，补入以保证空文件夹也被处理
    if (!keys.includes(entry.key)) { keys.push(entry.key) }
    return keys
  }

  /** 构造条目到目标目录的复制任务对（文件夹保持相对结构） */
  async function buildCopyPairs(entry: S3Entry, destPrefix: string): Promise<CopyPair[]> {
    if (!entry.isFolder) {
      const dest = joinPrefix(destPrefix, entry.name, false)
      // 目标与源相同：复制自身后再删源会直接删掉文件，必须拦截
      if (dest === entry.key) {
        throw new Error(i18n.destSameAsSource)
      }
      return [{ src: entry.key, dest }]
    }
    const destBase = joinPrefix(destPrefix, entry.name, true)
    // 目标不能是自身或自身子目录（复制/移动进自己会无限嵌套或自毁；startsWith 已覆盖相等情形）
    if (destBase.startsWith(entry.key)) {
      throw new Error(i18n.destInsideSelf)
    }
    const keys = await collectKeys(entry)
    return keys.map((src) => ({ src, dest: destBase + src.slice(entry.key.length) }))
  }

  /** 合并构建多个条目到目标目录的复制任务对（文件夹保持相对结构；守卫错误直接抛出） */
  async function buildPairs(entries: S3Entry[], destPrefix: string): Promise<CopyPair[]> {
    const pairs: CopyPair[] = []
    for (const entry of entries) {
      pairs.push(...await buildCopyPairs(entry, destPrefix))
    }
    return pairs
  }

  /**
   * 操作骨架：busy 状态、统一错误提示、操作日志与刷新。
   * fn 内已自行写日志的失败经 LoggedError 标记，避免 catch 中重复记录。
   * 业务收尾经 setLogHint 提供最终结果（批量计数 / 部分成功 / 安全失败说明）；
   * 未提供时按成功或抛出异常兜底记一条。
   */
  async function runOp(
    spec: OperationLogSpec,
    fn: (
      markChanged: (...prefixes: string[]) => void,
      setLogHint: (hint: OpLogHint) => void,
    ) => Promise<void>,
  ): Promise<void> {
    if (opBusy.value || deps.isTransferring()) { return }
    opError.value = ""
    opBusy.value = true
    const startedAt = Date.now()
    const changedPrefixes = new Set<string>()
    const logState: { hint: OpLogHint | null, failed: boolean, failure: unknown } = {
      hint: null,
      failed: false,
      failure: null,
    }
    try {
      await fn((...prefixes) => {
        for (const prefix of prefixes) { changedPrefixes.add(prefix) }
      }, (hint) => {
        logState.hint = hint
      })
    } catch (err) {
      logState.failed = true
      logState.failure = err
      const detail = summarizeS3ErrorText(getErrorMessage(err)) || "unknown"
      opError.value = detail
      showMessage(detail, 5000, "error")
    } finally {
      opBusy.value = false
      opProgress.value = null
      try {
        // 只有真正改变了远端前缀才失效缓存/刷新；预检失败不产生额外列举请求
        if (changedPrefixes.size > 0) { await deps.afterMutation([...changedPrefixes]) }
      } finally {
        const durationMs = Math.max(0, Date.now() - startedAt)
        if (logState.hint) {
          reportOperation(spec, { ...logState.hint, durationMs })
        } else if (logState.failed) {
          reportOperation(spec, {
            outcome: "failed",
            error: i18n.logUnknownError,
            durationMs,
          })
        } else {
          reportOperation(spec, { outcome: "success", durationMs })
        }
      }
    }
  }

  /** fn 内已记录过失败日志的错误标记：跳过 runOp 外层重复记账 */
  class LoggedError extends Error {
    constructor(message: string) {
      super(message)
      this.name = "LoggedError"
    }
  }

  /** 并发执行批量任务并收集失败项（复制/删除共用：失败计入清单但继续处理其余项） */
  async function runBatch<T extends CopyPair | string>(items: T[], label: string, run: (item: T) => Promise<void>): Promise<string[]> {
    const failed: string[] = []
    let done = 0
    opProgress.value = { label, done, total: items.length }
    await runWithConcurrency(items, FILE_OP_CONCURRENCY, async (item) => {
      try {
        await run(item)
      } catch {
        // 单项失败不影响其余项，错误由调用方按失败清单汇总（不在此重复记日志）
        failed.push(typeof item === "string" ? item : item.src)
      }
      done++
      opProgress.value = { label, done, total: items.length }
    })
    return failed
  }

  /** 并发执行复制任务对，返回失败的源 key 列表 */
  async function runCopies(pairs: CopyPair[], label: string): Promise<string[]> {
    const client = deps.requireClient()
    return runBatch(pairs, label, async (pair) => {
      await runWithRetriesOrThrow(
        () => copyObject(client, pair.src, pair.dest),
        undefined,
        isRetryableError,
      )
    })
  }

  /**
   * 移动/重命名共用骨架：全部复制成功后才批量删除源；任一复制失败则不删源。
   * 提示、日志与受影响前缀由调用方分别处理。
   */
  async function copyThenDelete(
    pairs: CopyPair[],
    copyLabel: string,
    deleteLabel: string,
  ): Promise<{ copyFailed: string[], deleteFailed: string[] }> {
    const copyFailed = await runCopies(pairs, copyLabel)
    if (copyFailed.length > 0) {
      return { copyFailed, deleteFailed: [] }
    }
    const deleteFailed = await runDeletes(pairs.map((pair) => pair.src), deleteLabel)
    return { copyFailed, deleteFailed }
  }

  /** 并发删除 key 列表，返回失败的 key 列表 */
  async function runDeletes(keys: string[], label: string): Promise<string[]> {
    const client = deps.requireClient()
    const uniqueKeys = [...new Set(keys)]
    const failed: string[] = []
    const total = uniqueKeys.length
    let done = 0
    const updateProgress = (): void => {
      opProgress.value = { label, done, total }
    }
    if (total === 0) { return failed }
    updateProgress()

    /** 单对象回退：仅用于服务端明确不支持 DeleteObjects 的端点 */
    const deleteSingleChunk = async (chunk: string[]): Promise<void> => {
      await runWithConcurrency(chunk, FILE_OP_CONCURRENCY, async (key) => {
        try {
          await runWithRetriesOrThrow(
            () => client.delete(key),
            undefined,
            isRetryableError,
          )
        } catch {
          failed.push(key)
        }
        done++
        updateProgress()
      })
    }

    for (let offset = 0; offset < total; offset += MAX_DELETE_OBJECTS_KEYS) {
      const chunk = uniqueKeys.slice(offset, offset + MAX_DELETE_OBJECTS_KEYS)
      if (isDeleteObjectsUnsupported(client)) {
        await deleteSingleChunk(chunk)
        continue
      }

      let batchFailed: string[] = []
      const result = await runWithRetries(async () => {
        const response = await deleteObjectsBatch(client, chunk)
        batchFailed = response.failed.map((error) => error.key)
      }, undefined, (err) => !(err instanceof DeleteObjectsUnsupportedError) && isRetryableError(err))

      if (!result.ok) {
        if (result.error instanceof DeleteObjectsUnsupportedError) {
          await deleteSingleChunk(chunk)
          continue
        }
        // 整批请求失败：把该批全部记入失败清单，后续批次仍继续
        failed.push(...chunk)
      } else {
        failed.push(...batchFailed)
      }
      done += chunk.length
      updateProgress()
    }
    return failed
  }

  /** 批量条目名摘要（单条用名称，多条用数量） */
  function summarizeNames(entries: S3Entry[]): string {
    return entries.length === 1 ? entries[0].name : `${entries.length} ${i18n.itemsUnit}`
  }

  /** 写一条失败日志（失败清单统一走 detail，供日志面板展开） */
  function logFailure(
    type: FileOpType,
    action: string,
    fileName: string,
    message: string,
    failed: string[],
    itemCount?: number,
  ): void {
    deps.addLog({ type, action, fileName, itemCount, success: false, message, detail: buildFailDetail(failed) })
  }

  /** 过滤掉已位于目标目录的条目；全部被过滤时提示并返回 null（不产生日志与刷新） */
  function filterEntriesOutsideDestination(entries: S3Entry[], destPrefix: string): S3Entry[] | null {
    const targets = entries.filter((e) => parentPrefix(e.key) !== destPrefix)
    if (targets.length === 0) {
      // 提示："目标位置与源相同，无需移动/复制"
      showMessage(i18n.destSameAsSource, 3000, "info")
      return null
    }
    return targets
  }

  // ========== 公开操作 ==========

  /** 新建文件夹（名称合法性由调用方 FmNameDialog 校验） */
  async function createNewFolder(parentDirPrefix: string, name: string): Promise<void> {
    const trimmed = name.trim()
    await runOp({
      module: "s3FileManager",
      action: "fm.createFolder",
      title: i18n.logCreateFolder,
      target: trimmed,
    }, async (markChanged, setLogHint) => {
      const client = deps.requireClient()
      try {
        await createFolder(client, joinPrefix(parentDirPrefix, trimmed, true))
        markChanged(parentDirPrefix)
        deps.addLog({ type: "createFolder", action: i18n.actionCreateFolder, fileName: trimmed, success: true })
        showMessage(i18n.createFolderSuccess, 2000, "info")
        setLogHint({ outcome: "success", target: trimmed })
      } catch (err) {
        deps.addLog({ type: "createFolder", action: i18n.actionCreateFolder, fileName: trimmed, success: false, message: getErrorMessage(err) })
        throw err
      }
    })
  }

  /** 重命名（复制到新名 → 全部成功后删除源） */
  async function renameEntry(entry: S3Entry, newName: string): Promise<void> {
    const trimmed = newName.trim()
    const target = `${entry.name} → ${trimmed}`
    await runOp({
      module: "s3FileManager",
      action: "fm.rename",
      title: i18n.logRenameItem,
      target,
    }, async (markChanged, setLogHint) => {
      const parent = parentPrefix(entry.key)
      try {
        // 借用 buildCopyPairs：key 仍为旧路径（源），name 换新名（目标拼接用）
        const pairs = await buildCopyPairs({ ...entry, name: trimmed }, parent)
        const { copyFailed, deleteFailed } = await copyThenDelete(pairs, i18n.statusCopying, i18n.statusDeleting)
        if (pairs.length > copyFailed.length) { markChanged(parent) }
        if (copyFailed.length > 0) {
          logFailure("rename", i18n.actionRename, entry.name, i18n.renameFailed, copyFailed)
          setLogHint({
            outcome: copyFailed.length < pairs.length ? "partial" : "failed",
            target,
            facts: [
              { label: i18n.logItemCount, value: String(pairs.length) },
              { label: i18n.logFailureCount, value: String(copyFailed.length) },
            ],
            error: i18n.renameFailed,
          })
          throw new LoggedError(i18n.renameFailed)
        }
        deps.addLog({
          type: "rename", action: i18n.actionRename,
          fileName: `${entry.name} → ${trimmed}`,
          success: deleteFailed.length === 0,
          message: deleteFailed.length > 0 ? i18n.moveDeleteFailed : undefined,
          detail: buildFailDetail(deleteFailed),
        })
        showMessage(deleteFailed.length === 0 ? i18n.renameSuccess : i18n.moveDeleteFailed, 3000, deleteFailed.length === 0 ? "info" : "error")
        setLogHint({
          outcome: deleteFailed.length === 0 ? "success" : "partial",
          target,
          facts: [
            { label: i18n.logItemCount, value: String(pairs.length) },
            { label: i18n.logFailureCount, value: String(deleteFailed.length) },
          ],
          error: deleteFailed.length === 0 ? undefined : i18n.moveDeleteFailed,
        })
      } catch (err) {
        // 其余异常（buildCopyPairs 守卫 / 列举失败）在此补记失败日志；已记账的经 LoggedError 跳过
        if (!(err instanceof LoggedError)) {
          logFailure("rename", i18n.actionRename, entry.name, getErrorMessage(err), [])
        }
        throw err
      }
    })
  }

  /** 复制条目到目标目录（已在目标目录的条目跳过） */
  async function copyEntries(entries: S3Entry[], destPrefix: string): Promise<void> {
    const targets = filterEntriesOutsideDestination(entries, destPrefix)
    if (!targets) { return }
    const target = summarizeNames(targets)
    await runOp({
      module: "s3FileManager",
      action: "fm.copy",
      title: i18n.logCopyItems,
      target,
    }, async (markChanged, setLogHint) => {
      const pairs = await buildPairs(targets, destPrefix)
      const failed = await runCopies(pairs, i18n.statusCopying)
      if (pairs.length > failed.length) { markChanged(destPrefix) }
      deps.addLog({
        type: "copy", action: i18n.actionCopy,
        fileName: summarizeNames(targets), itemCount: pairs.length,
        success: failed.length === 0,
        message: failed.length > 0 ? `${failed.length} ${i18n.logFailed}` : undefined,
        detail: buildFailDetail(failed),
      })
      setLogHint({
        outcome: failed.length === 0 ? "success" : (failed.length < pairs.length ? "partial" : "failed"),
        target,
        facts: [
          { label: i18n.logItemCount, value: String(pairs.length) },
          { label: i18n.logFailureCount, value: String(failed.length) },
        ],
        error: failed.length === 0 ? undefined : i18n.copyFailed,
      })
      if (failed.length > 0) { throw new LoggedError(i18n.copyFailed) }
      showMessage(i18n.copySuccess, 2000, "info")
    })
  }

  /** 移动条目到目标目录（全部复制成功后才批量删除源，失败不删源；已在目标目录的条目跳过） */
  async function moveEntries(entries: S3Entry[], destPrefix: string): Promise<void> {
    const targets = filterEntriesOutsideDestination(entries, destPrefix)
    if (!targets) { return }
    const target = summarizeNames(targets)
    await runOp({
      module: "s3FileManager",
      action: "fm.move",
      title: i18n.logMoveItems,
      target,
    }, async (markChanged, setLogHint) => {
      const pairs = await buildPairs(targets, destPrefix)
      const { copyFailed, deleteFailed } = await copyThenDelete(pairs, i18n.statusCopying, i18n.statusDeleting)
      if (pairs.length > copyFailed.length) { markChanged(destPrefix) }
      if (copyFailed.length > 0) {
        logFailure("move", i18n.actionMove, summarizeNames(targets), i18n.moveFailed, copyFailed, pairs.length)
        setLogHint({
          outcome: copyFailed.length < pairs.length ? "partial" : "failed",
          target,
          facts: [
            { label: i18n.logItemCount, value: String(pairs.length) },
            { label: i18n.logFailureCount, value: String(copyFailed.length) },
          ],
          error: i18n.moveFailed,
        })
        throw new LoggedError(i18n.moveFailed)
      }
      if (deleteFailed.length < pairs.length) {
        for (const pair of pairs) { markChanged(parentPrefix(pair.src)) }
      }
      deps.addLog({
        type: "move", action: i18n.actionMove,
        fileName: summarizeNames(targets), itemCount: pairs.length,
        success: deleteFailed.length === 0,
        message: deleteFailed.length > 0 ? i18n.moveDeleteFailed : undefined,
        detail: buildFailDetail(deleteFailed),
      })
      showMessage(deleteFailed.length === 0 ? i18n.moveSuccess : i18n.moveDeleteFailed, 3000, deleteFailed.length === 0 ? "info" : "error")
      setLogHint({
        outcome: deleteFailed.length === 0 ? "success" : "partial",
        target,
        facts: [
          { label: i18n.logItemCount, value: String(pairs.length) },
          { label: i18n.logFailureCount, value: String(deleteFailed.length) },
        ],
        error: deleteFailed.length === 0 ? undefined : i18n.moveDeleteFailed,
      })
    })
  }

  /** 删除条目（文件夹递归；确认弹窗由调用方处理） */
  async function deleteEntries(entries: S3Entry[]): Promise<void> {
    const target = summarizeNames(entries)
    await runOp({
      module: "s3FileManager",
      action: "fm.delete",
      title: i18n.logDeleteItems,
      target,
    }, async (markChanged, setLogHint) => {
      const keySet = new Set<string>()
      for (const entry of entries) {
        for (const key of await collectKeys(entry)) { keySet.add(key) }
      }
      const failed = await runDeletes([...keySet], i18n.statusDeleting)
      if (failed.length < keySet.size) {
        for (const entry of entries) { markChanged(parentPrefix(entry.key)) }
      }
      deps.addLog({
        type: "delete", action: i18n.actionDelete,
        fileName: summarizeNames(entries), itemCount: keySet.size,
        success: failed.length === 0,
        message: failed.length > 0 ? `${failed.length} ${i18n.logFailed}` : undefined,
        detail: buildFailDetail(failed),
      })
      setLogHint({
        outcome: failed.length === 0 ? "success" : (failed.length < keySet.size ? "partial" : "failed"),
        target,
        facts: [
          { label: i18n.logItemCount, value: String(keySet.size) },
          { label: i18n.logFailureCount, value: String(failed.length) },
        ],
        error: failed.length === 0 ? undefined : i18n.deleteFailed,
      })
      if (failed.length > 0) { throw new LoggedError(i18n.deleteFailed) }
      showMessage(i18n.deleteSuccess, 2000, "info")
    })
  }

  return {
    opBusy,
    opProgress,
    opError,
    createNewFolder,
    renameEntry,
    copyEntries,
    moveEntries,
    deleteEntries,
  }
}
