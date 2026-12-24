/**
 * S3 文件管理器上传/下载 composable
 *
 * 上传：Electron 多选文件 → 共享层大文件感知上传（文件管理器 >16MB 自动 16MB 分片、
 * 默认 2 片并发；分片内重试；存储端不支持分片时由共享层降级整包并告警）→ 带字节进度上报。
 * 下载：选择目标目录 → 流式写盘（文件夹递归保持相对结构）。
 * 进度经面板内进度条 + 状态栏任务双通道上报，整数百分比变化才更新响应式。
 *
 * 上传与下载共用同一套批处理骨架（`runTransferBatch`）：硬取消、字节分数聚合、
 * 失败清单收集只写一份，两条链路仅在「单个任务怎么执行」上不同。
 */
import { ref } from "vue"
import type { Ref } from "vue"
import { showMessage } from "siyuan"
import type { S3Client } from "@/utils/s3/s3Client"
import { runWithConcurrency, runWithRetriesOrThrow } from "@/utils/s3/concurrency"
import { summarizeS3ErrorText } from "@/utils/s3/errorText"
import { uploadFileSmart } from "@/utils/s3/s3Multipart"
import { createFolder } from "@/utils/s3/s3ObjectOps"
import { getNodeModules } from "@/utils/nodeModules"
import { pickDirectory, pickFiles, getPathsFromFiles } from "@/utils/electronDialog"
import { getErrorMessage } from "@/utils/stringUtils"
import { useStatusBarTask } from "@/features/statusBar/composables/useStatusBarTask"
import type { OperationLogFact, OperationLogSpec } from "@/utils/operationLog"
import { reportOperation } from "@/utils/operationLog"
import type { ConfirmRequest, FileOpLog, S3Entry, S3FileManagerI18n } from "../types"
import {
  FILE_MANAGER_MULTIPART_THRESHOLD,
  FILE_MANAGER_PART_CONCURRENCY,
  FILE_OP_CONCURRENCY,
  TRANSFER_CONCURRENCY,
} from "../types"
import {
  buildFailDetail,
  findUploadConflictNames,
  isSafeRelativeKeyPath,
  isValidEntryName,
  nameFromKey,
} from "../utils"
import { runTransferBatch } from "./transferBatch"

/** 传输进度状态 */
export interface TransferProgress {
  label: string
  currentFile: string
  done: number
  total: number
  percent: number
  /** 字节总量未知（存储端未回 Content-Length）→ 进度条切不定态 */
  indeterminate: boolean
}

/** 单个上传任务：本地绝对路径 → 目标 key（含展示名） */
interface UploadTask {
  path: string
  key: string
  name: string
}

/**
 * 一次遍历本地目录树，同时收集文件绝对路径与空目录远端前缀。
 * 空目录在 S3 里没有对应对象，必须补 0 字节占位对象才能在远端保真；
 * 此前拆成 collectDirFiles + collectEmptyDirs 两次递归 readdir，目录树被完整读了两遍。
 */
async function scanLocalDir(
  fs: typeof import("node:fs"),
  pathMod: typeof import("node:path"),
  dir: string,
  remotePrefix: string,
): Promise<{ files: string[], emptyDirs: string[] }> {
  const entries = await fs.promises.readdir(dir, { withFileTypes: true })
  if (entries.length === 0) { return { files: [], emptyDirs: [remotePrefix] } }
  const files: string[] = []
  const emptyDirs: string[] = []
  for (const ent of entries) {
    const full = pathMod.join(dir, ent.name)
    if (ent.isDirectory()) {
      const child = await scanLocalDir(fs, pathMod, full, `${remotePrefix}${ent.name}/`)
      files.push(...child.files)
      emptyDirs.push(...child.emptyDirs)
    } else if (ent.isFile()) {
      files.push(full)
    }
  }
  return { files, emptyDirs }
}

/** 拖入项展开结果 */
interface DroppedTaskPlan {
  /** 待上传文件任务 */
  tasks: UploadTask[]
  /** 空目录占位 key（目录结构保真用，runUpload 内统一 PUT） */
  placeholders: string[]
  /** 顶层项名（仅用于日志摘要计数） */
  topLevelNames: string[]
  /**
   * 顶层"文件"项名，供撞名确认使用。
   * 不含文件夹名：S3 里同名文件夹是合并、不是覆盖，对文件夹报"将被覆盖"是假警报。
   */
  fileNames: string[]
  /** stat 失败被跳过的项名 */
  skipped: string[]
}

/** 把拖入的本地路径展开为上传任务（目录递归并保持相对结构，空目录补占位对象） */
async function collectDropTasks(
  fs: typeof import("node:fs"),
  pathMod: typeof import("node:path"),
  paths: string[],
  destPrefix: string,
): Promise<DroppedTaskPlan> {
  const plan: DroppedTaskPlan = { tasks: [], placeholders: [], topLevelNames: [], fileNames: [], skipped: [] }
  for (const p of paths) {
    let stat
    try {
      stat = await fs.promises.stat(p)
    } catch (err) {
      // stat 失败（文件在拖入后被删/无权限）不再静默丢弃：计入失败清单并在结束时提示
      console.warn("[S3文件管理] 读取拖入项失败:", p, getErrorMessage(err))
      plan.skipped.push(pathMod.basename(p))
      continue
    }
    const baseName = pathMod.basename(p)
    plan.topLevelNames.push(baseName)
    if (stat.isDirectory()) {
      const scan = await scanLocalDir(fs, pathMod, p, `${destPrefix}${baseName}/`)
      plan.placeholders.push(...scan.emptyDirs)
      for (const filePath of scan.files) {
        const rel = filePath.slice(p.length + 1).split(pathMod.sep).join("/")
        plan.tasks.push({ path: filePath, name: pathMod.basename(filePath), key: `${destPrefix}${baseName}/${rel}` })
      }
    } else {
      plan.tasks.push({ path: p, name: baseName, key: `${destPrefix}${baseName}` })
      plan.fileNames.push(baseName)
    }
  }
  return plan
}

export function useS3Transfer(deps: {
  requireClient: () => S3Client
  i18n: S3FileManagerI18n
  currentPrefix: Ref<string>
  getEntries: () => S3Entry[]
  addLog: (entry: Omit<FileOpLog, "id" | "time" | "hostname">) => void
  /** 传输完成后回调：仅失效受影响前缀，并在当前目录受影响时刷新 */
  afterMutation: (affectedPrefixes?: string[]) => Promise<void>
  /** 确认回调（由宿主的共享确认框承载，返回 Promise<boolean>） */
  requestConfirm: ConfirmRequest
  /** 面板是否已卸载：卸载后不再触发刷新等副作用 */
  isDisposed: () => boolean
}) {
  const { i18n } = deps

  const transferring = ref(false)
  const transferProgress = ref<TransferProgress | null>(null)
  /** 最近一次传输失败的短摘要（供面板内提示条展示，不写控制台） */
  const transferError = ref("")
  /**
   * 取消标志：置真后并发池的 worker 在下一个任务开始前退出；同时在途请求经
   * transferAbort 的 AbortSignal 中止（Multipart 会 abort 会话，下载会清理临时文件）。
   * 每次传输开始时复位。
   */
  let cancelRequested = false
  /** 当前批次的硬取消通道：取消时中止在途请求/分片，而不是等整份文件传完 */
  let transferAbort: AbortController | null = null

  const statusTask = useStatusBarTask("s3-file-manager", "mdi:folder-network")

  /** 用户请求取消：停止后续任务，并通过 AbortSignal 中止在途请求/分片 */
  function cancelTransfers(): void {
    cancelRequested = true
    transferAbort?.abort()
  }

  /** 更新进度（整数百分比变化才触发响应式，避免高频更新；fraction 为全部进行中任务的字节分数之和） */
  function reportProgress(label: string, currentFile: string, done: number, total: number, fraction: number, indeterminate = false): void {
    const percent = indeterminate ? 0 : Math.round(((done + fraction) / total) * 100)
    const prev = transferProgress.value
    if (
      prev && prev.percent === percent && prev.currentFile === currentFile
      && prev.indeterminate === indeterminate && prev.done === done && prev.total === total
    ) { return }
    transferProgress.value = { label, currentFile, done, total, percent, indeterminate }
    statusTask.progress({ label, percent: indeterminate ? undefined : percent })
  }

  /** 带重试执行单个传输任务（重试循环走共享层，耗尽后抛最后一次异常） */
  async function withRetries(task: () => Promise<void>): Promise<void> {
    await runWithRetriesOrThrow(task)
  }

  /** 传输结束统一收尾：复位状态，仅在未卸载且确有成功项时刷新目录 */
  async function finishTransfer(successCount: number, affectedPrefix?: string): Promise<void> {
    transferring.value = false
    transferProgress.value = null
    transferAbort = null
    // 面板已卸载（插件卸载 / 重复注册销毁旧实例）时不再发网络请求
    if (successCount > 0 && !deps.isDisposed()) {
      await deps.afterMutation(affectedPrefix ? [affectedPrefix] : undefined)
    }
  }

  /**
   * 重名覆盖确认：有冲突才弹确认框，返回是否继续。
   * `lines` 为逐行展示的冲突条目（上传侧传文件名列表，下载侧可传单条汇总串）。
   */
  async function confirmOverwrite(lines: string[], actionText: string): Promise<boolean> {
    if (lines.length === 0) { return true }
    return deps.requestConfirm(actionText, `${i18n.overwriteConfirm}\n${lines.join("\n")}`, { confirmText: actionText })
  }

  // ========== 上传 ==========

  /** 核心并发上传：逐文件走共享层大文件感知上传 → 汇总日志与状态栏上报 */
  async function runUpload(
    tasks: UploadTask[],
    summaryName: string,
    folderPlaceholders: string[] = [],
    destPrefix?: string,
  ): Promise<void> {
    // 空目录占位也是有效工作：仅"既无文件又无占位"才是空转
    if (transferring.value || (tasks.length === 0 && folderPlaceholders.length === 0)) { return }
    const client = deps.requireClient()

    const startedAt = Date.now()
    const totalCount = tasks.length || folderPlaceholders.length
    const logSpec: OperationLogSpec = {
      module: "s3FileManager",
      action: "fm.upload",
      title: i18n.logUploadFiles,
      target: tasks.length === 1 ? tasks[0].name : summaryName,
    }
    let logged = false

    transferring.value = true
    transferError.value = ""
    cancelRequested = false
    transferAbort = new AbortController()
    const failed: string[] = []
    let successCount = 0
    /** 本批次首个失败（批末统一记一条，避免逐文件 + 重试刷屏） */
    let firstFailure: { label: string, error: string } | undefined
    const buildFacts = (): OperationLogFact[] => [
      { label: i18n.logFileCount, value: String(totalCount) },
      { label: i18n.logSuccessCount, value: String(successCount) },
      { label: i18n.logFailureCount, value: String(failed.length) },
    ]

    try {
      // 空文件夹没有文件任务，但需要占位对象才能在远端保真（拖入"只有空子文件夹的目录"）
      if (folderPlaceholders.length > 0) {
        await runWithConcurrency(folderPlaceholders, TRANSFER_CONCURRENCY, async (key) => {
          if (cancelRequested) { return }
          try {
            await createFolder(client, key)
            successCount++
          } catch (err) {
            firstFailure ??= { label: key, error: getErrorMessage(err) }
            failed.push(nameFromKey(key))
          }
        })
      }

      const batch = await runTransferBatch(
        tasks.map((task) => ({
          key: task.key,
          label: task.name,
          context: task.path,
          // 共享层入口：文件管理器显式降低分片阈值并在内部重试，避免外层整文件重传
          run: (onProgress: (fraction: number) => void) =>
            uploadFileSmart(
              client, task.path, task.key,
              (sent, total) => onProgress(sent / total),
              {
                multipartThreshold: FILE_MANAGER_MULTIPART_THRESHOLD,
                partConcurrency: FILE_MANAGER_PART_CONCURRENCY,
                retry: true,
                signal: transferAbort?.signal,
              },
            ),
        })),
        {
          label: i18n.statusUploading,
          isCancelled: () => cancelRequested,
          report: reportProgress,
          onTaskError: (task, err) => {
            // 卸载后不再暴露本地路径（可能含用户目录名），退回远端 key 仍具可定位性
            firstFailure ??= {
              label: deps.isDisposed() ? task.key : (task.context ?? task.key),
              error: getErrorMessage(err),
            }
          },
        },
      )
      failed.push(...batch.failed)
      successCount += batch.successCount
      if (firstFailure) {
        transferError.value = summarizeS3ErrorText(firstFailure.error) || "unknown"
      }

      // 软取消的批次不算"上传失败"：未开始的任务不计入 failed，成功照常记录
      if (cancelRequested) {
        reportOperation(logSpec, {
          outcome: "cancelled",
          facts: buildFacts(),
          durationMs: Math.max(0, Date.now() - startedAt),
        })
        logged = true
        statusTask.complete(i18n.uploadCancelled)
        showMessage(i18n.uploadCancelled, 2000, "info")
      } else {
        const success = failed.length === 0
        deps.addLog({
          type: "upload", action: i18n.actionUpload,
          fileName: tasks.length === 1 ? tasks[0].name : summaryName,
          // 只建空目录时没有文件任务，此时按"新建的占位目录数"计
          itemCount: tasks.length || folderPlaceholders.length,
          success,
          message: success ? undefined : `${failed.length} ${i18n.logFailed}: ${failed.join(", ")}`,
          detail: buildFailDetail(failed),
        })
        reportOperation(logSpec, {
          outcome: success ? "success" : (successCount > 0 ? "partial" : "failed"),
          facts: buildFacts(),
          error: success ? undefined : i18n.uploadFailed,
          durationMs: Math.max(0, Date.now() - startedAt),
        })
        logged = true
        if (success) {
          statusTask.complete(i18n.uploadSuccess)
          showMessage(i18n.uploadSuccess, 2000, "info")
        } else {
          statusTask.fail(i18n.uploadFailed)
          showMessage(`${i18n.uploadFailed}: ${failed.join(", ")}`, 5000, "error")
        }
      }
    } catch (err) {
      if (!logged) {
        reportOperation(logSpec, {
          outcome: "failed",
          facts: buildFacts(),
          error: i18n.uploadFailed,
          durationMs: Math.max(0, Date.now() - startedAt),
        })
      }
      throw err
    } finally {
      await finishTransfer(successCount, destPrefix)
    }
  }

  /** 选择本地文件并上传到当前目录（重名确认覆盖；大文件由共享层自动分片） */
  async function uploadFiles(): Promise<void> {
    if (transferring.value) { return }
    deps.requireClient()
    // 入口固化目标前缀：选择对话框期间的目录切换不应改变本批上传落点
    const destPrefix = deps.currentPrefix.value
    const paths = await pickFiles(i18n.pickUploadFiles)
    if (!paths || paths.length === 0) { return }

    const node = getNodeModules()
    if (!node) {
      showMessage(i18n.desktopOnly, 3000, "error")
      return
    }
    const { path } = node

    // 重名覆盖确认
    const conflicts = findUploadConflictNames(deps.getEntries(), paths.map((p) => path.basename(p)))
    if (!await confirmOverwrite(conflicts, i18n.upload)) { return }

    const tasks: UploadTask[] = paths.map((p) => {
      const name = path.basename(p)
      return { path: p, name, key: `${destPrefix}${name}` }
    })
    await runUpload(tasks, `${paths.length} ${i18n.itemsUnit}`, [], destPrefix)
  }

  /** 拖入的文件/文件夹上传到当前目录（文件夹递归保持相对结构；重名确认覆盖） */
  async function uploadDropped(files: File[]): Promise<void> {
    if (transferring.value || files.length === 0) { return }
    deps.requireClient()
    // 入口固化目标前缀：任务构建期间含多次 await（stat/递归收集），期间切换目录不应改变本批上传落点
    const destPrefix = deps.currentPrefix.value
    const node = getNodeModules()
    if (!node) {
      showMessage(i18n.desktopOnly, 3000, "error")
      return
    }
    const paths = getPathsFromFiles(files)
    if (paths.length === 0) {
      // 取不到磁盘路径（Electron 32+ webUtils 不可用时也会走到这里）
      showMessage(i18n.desktopOnly, 3000, "error")
      return
    }

    const plan = await collectDropTasks(node.fs, node.path, paths, destPrefix)
    if (plan.tasks.length === 0 && plan.placeholders.length === 0) {
      // 全部条目都读取失败时必须有可见反馈，否则用户拖入后毫无反应
      showMessage(`${i18n.uploadFailed}: ${plan.skipped.join(", ")}`, 5000, "error")
      return
    }

    // 重名覆盖确认：只比对顶层"文件"与远端同名文件。
    // 同名文件夹是合并而非覆盖（不提示）；文件夹内部同名文件的覆盖需逐个 HEAD，
    // 代价与收益不成比例，属已知缺口（见 README「已知约束」）
    const conflicts = findUploadConflictNames(deps.getEntries(), plan.fileNames)
    if (!await confirmOverwrite(conflicts, i18n.upload)) { return }

    // 只拖入空文件夹时文件任务为 0，摘要退回顶层项数，避免日志出现"0 项"
    const summaryCount = plan.tasks.length || plan.topLevelNames.length
    await runUpload(plan.tasks, `${summaryCount} ${i18n.itemsUnit}`, plan.placeholders, destPrefix)
  }

  // ========== 下载 ==========

  /** 收集下载任务：文件 → 目录/名称；文件夹 → 递归列举并保持相对结构。
   *  同时返回空文件夹的本地目录列表（无文件任务但仍需 mkdir 保真）。 */
  async function collectDownloadTasks(
    entries: S3Entry[],
    destDir: string,
    pathMod: { join: (...parts: string[]) => string; sep: string },
    signal?: AbortSignal,
  ): Promise<{ tasks: { key: string; dest: string }[]; emptyDirs: string[] }> {
    const client = deps.requireClient()
    /** 目标目录必须带分隔符参与前缀比较，避免 /tmp/foo 与 /tmp/foobar 兄弟目录误判为同目录 */
    const destRoot = destDir.endsWith(pathMod.sep) ? destDir : `${destDir}${pathMod.sep}`
    const tasks: { key: string; dest: string }[] = []
    const emptyDirs: string[] = []
    for (const entry of entries) {
      if (!isValidEntryName(entry.name)) {
        throw new Error(`Unsafe S3 object name for download: ${entry.name}`)
      }
      if (!entry.isFolder) { tasks.push({ key: entry.key, dest: pathMod.join(destDir, entry.name) }) }
    }
    const folderEntries = entries.filter((entry) => entry.isFolder)
    // 多个选中文件夹并行列举；每个文件夹内部仍按页完整收集后再传输
    const listingAbort = new AbortController()
    const onOuterAbort = (): void => { listingAbort.abort() }
    if (signal?.aborted) {
      listingAbort.abort()
    } else {
      signal?.addEventListener("abort", onOuterAbort, { once: true })
    }
    let firstListingError: unknown
    let hasListingError = false
    try {
      await runWithConcurrency(folderEntries, FILE_OP_CONCURRENCY, async (entry) => {
        try {
          const entryDir = pathMod.join(destDir, entry.name)
          const all = await client.list(entry.key, { failOnIncomplete: true, signal: listingAbort.signal })
          let hasFiles = false
          for (const f of all) {
            // 跳过文件夹占位对象（key 以 / 结尾）
            if (f.key.endsWith("/")) { continue }
            // 防止恶意 key 通过 ../ 越界写入目标目录之外
            const relative = f.key.slice(entry.key.length)
            if (!isSafeRelativeKeyPath(relative)) {
              console.warn(`[S3文件管理] 跳过不安全的下载路径: ${f.key}`)
              continue
            }
            const dest = pathMod.join(destDir, entry.name, ...relative.split("/"))
            if (!dest.startsWith(destRoot)) { continue }
            hasFiles = true
            tasks.push({ key: f.key, dest })
          }
          // 空文件夹本地目录保真（有文件的目录由 download 内建 mkdir 覆盖）
          if (!hasFiles) { emptyDirs.push(entryDir) }
        } catch (err) {
          // 一个文件夹列举失败时中止同批其他列举，避免继续消耗请求
          if (!hasListingError) {
            firstListingError = err
            hasListingError = true
          }
          listingAbort.abort()
          throw err
        }
      })
    } catch (err) {
      // 中止兄弟请求会先产生 AbortError；优先保留真正的首个失败原因
      if (hasListingError) { throw firstListingError }
      throw err
    } finally {
      signal?.removeEventListener("abort", onOuterAbort)
    }
    return { tasks, emptyDirs }
  }

  /** 下载选中条目到本地目录（流式写盘，文件夹递归） */
  async function downloadEntries(entries: S3Entry[]): Promise<void> {
    if (transferring.value || entries.length === 0) { return }
    const client = deps.requireClient()
    const node = getNodeModules()
    if (!node) {
      showMessage(i18n.desktopOnly, 3000, "error")
      return
    }
    const destDir = await pickDirectory(i18n.pickDownloadDir)
    if (!destDir) { return }

    const startedAt = Date.now()
    const logSpec: OperationLogSpec = {
      module: "s3FileManager",
      action: "fm.download",
      title: i18n.logDownloadFiles,
      target: entries.length === 1 ? entries[0].name : `${entries.length} ${i18n.itemsUnit}`,
    }
    let logged = false

    transferring.value = true
    transferError.value = ""
    cancelRequested = false
    transferAbort = new AbortController()
    const failed: string[] = []
    let successCount = 0
    let taskCount = 0
    /** 本批次首个失败（批末统一记一条） */
    let firstFailure: { label: string, error: string } | undefined
    /** 单文件下载且字节数未知时，进度条切不定态（多任务仍可按完成数推进） */
    let byteTotalUnknown = false
    const buildFacts = (): OperationLogFact[] => [
      { label: i18n.logFileCount, value: String(taskCount) },
      { label: i18n.logSuccessCount, value: String(successCount) },
      { label: i18n.logFailureCount, value: String(failed.length) },
    ]

    try {
      const collected = await collectDownloadTasks(entries, destDir, node.path, transferAbort?.signal)
      const tasks = collected.tasks
      taskCount = tasks.length
      // 空文件夹保真：本地目录照建（不是失败），但无下载任务时不弹进度条
      if (collected.emptyDirs.length > 0) {
        await runWithConcurrency(collected.emptyDirs, FILE_OP_CONCURRENCY, async (dir) => {
          await node.fs.promises.mkdir(dir, { recursive: true })
        })
      }
      if (tasks.length === 0) {
        // 空文件夹（或仅含占位对象）不是失败，不该弹红色错误条
        showMessage(i18n.emptyFolder, 3000, "info")
        return
      }

      // 下载覆盖确认：createWriteStream 默认 'w' 会静默截断同名本地文件，
      // 与上传侧的撞名确认对齐——先 stat 目标，已存在才弹确认
      const existingDests: string[] = []
      const destSet = new Set<string>()
      const uniqueDestTasks = tasks.filter((task) => {
        if (destSet.has(task.dest)) { return false }
        destSet.add(task.dest)
        return true
      })
      await runWithConcurrency(uniqueDestTasks, FILE_OP_CONCURRENCY, async (task) => {
        try {
          await node.fs.promises.stat(task.dest)
          existingDests.push(task.dest)
        } catch {
          // 不存在 → 可下载
        }
      })
      if (existingDests.length > 0) {
        const display = existingDests.map((p) => node.path.basename(p))
        const summary = display.length > 3 ? `${display.length} ${i18n.itemsUnit}` : display.join(", ")
        if (!await confirmOverwrite([summary], i18n.download)) { return }
      }

      // 同一目录下大量文件只建一次目录，避免每个 client.download 都重复 mkdir
      const targetDirs = [...new Set(tasks.map((task) => node.path.dirname(task.dest)))]
      await runWithConcurrency(targetDirs, FILE_OP_CONCURRENCY, async (dir) => {
        await node.fs.promises.mkdir(dir, { recursive: true })
      })

      // 单文件下载的字节总量未知与否，取决于首个任务回调里的 total
      if (tasks.length === 1) { byteTotalUnknown = true }
      const batch = await runTransferBatch(
        tasks.map((task) => ({
          key: task.key,
          label: nameFromKey(task.key),
          // 目标目录已按唯一目录预建，download 不再逐文件 mkdir
          run: (onProgress: (fraction: number) => void) =>
            withRetries(() => client.download(task.key, task.dest, (received, total) => {
              // total 取 Content-Length：代理分块传输未给该头时为 0 → 单文件切不定态
              if (total > 0) {
                byteTotalUnknown = false
                onProgress(received / total)
              } else {
                onProgress(0)
              }
            }, transferAbort?.signal, { ensureDir: false })),
        })),
        {
          label: i18n.statusDownloading,
          isCancelled: () => cancelRequested,
          report: reportProgress,
          isIndeterminate: (count) => byteTotalUnknown && count === 1,
          onTaskError: (task, err) => {
            firstFailure ??= { label: task.key, error: getErrorMessage(err) }
          },
        },
      )
      failed.push(...batch.failed)
      successCount += batch.successCount
      if (firstFailure) {
        transferError.value = summarizeS3ErrorText(firstFailure.error) || "unknown"
      }

      // 取消的批次不算"下载失败"
      if (cancelRequested) {
        reportOperation(logSpec, {
          outcome: "cancelled",
          facts: buildFacts(),
          durationMs: Math.max(0, Date.now() - startedAt),
        })
        logged = true
        statusTask.complete(i18n.downloadCancelled)
        showMessage(i18n.downloadCancelled, 2000, "info")
      } else {
        const success = failed.length === 0
        deps.addLog({
          type: "download", action: i18n.actionDownload,
          fileName: entries.length === 1 ? entries[0].name : `${entries.length} ${i18n.itemsUnit}`,
          itemCount: tasks.length,
          success,
          message: success ? destDir : `${failed.length} ${i18n.logFailed}`,
          // 本地路径结构化落库：日志面板据此渲染"打开文件夹"按钮（不靠解析 message 文本）
          localPath: success ? destDir : undefined,
          detail: buildFailDetail(failed),
        })
        reportOperation(logSpec, {
          outcome: success ? "success" : (successCount > 0 ? "partial" : "failed"),
          facts: buildFacts(),
          error: success ? undefined : i18n.downloadFailed,
          durationMs: Math.max(0, Date.now() - startedAt),
        })
        logged = true
        if (success) {
          statusTask.complete(i18n.downloadSuccess)
          showMessage(`${i18n.downloadSuccess}: ${destDir}`, 3000, "info")
        } else {
          statusTask.fail(i18n.downloadFailed)
          showMessage(`${i18n.downloadFailed} (${failed.length})`, 5000, "error")
        }
      }
    } catch (err) {
      if (cancelRequested) {
        if (!logged) {
          reportOperation(logSpec, {
            outcome: "cancelled",
            facts: buildFacts(),
            durationMs: Math.max(0, Date.now() - startedAt),
          })
        }
        statusTask.complete(i18n.downloadCancelled)
        showMessage(i18n.downloadCancelled, 2000, "info")
        return
      }
      statusTask.fail(i18n.downloadFailed)
      const detail = summarizeS3ErrorText(getErrorMessage(err)) || "unknown"
      transferError.value = detail
      showMessage(`${i18n.downloadFailed}: ${detail}`, 5000, "error")
      // 任务构建失败也要写入操作日志，保持所有文件操作可追溯
      deps.addLog({
        type: "download", action: i18n.actionDownload,
        fileName: entries.length === 1 ? entries[0].name : `${entries.length} ${i18n.itemsUnit}`,
        itemCount: taskCount,
        success: false,
        message: detail,
      })
      if (!logged) {
        reportOperation(logSpec, {
          outcome: "failed",
          facts: buildFacts(),
          error: i18n.downloadFailed,
          durationMs: Math.max(0, Date.now() - startedAt),
        })
      }
    } finally {
      // 下载不改变远端，无需刷新目录
      await finishTransfer(0)
    }
  }

  return {
    transferring,
    transferProgress,
    transferError,
    uploadFiles,
    uploadDropped,
    downloadEntries,
    cancelTransfers,
  }
}
