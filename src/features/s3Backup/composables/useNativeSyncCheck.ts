// 思源内置同步 S3 的只读检查（配置读取 + 云端快照列举 + 增量比对）
import type { BackupManager } from "../modules/BackupManager"
import type { DataChangeWatcher } from "../modules/dataChangeWatcher"
import type {
  LatestDataScanResult,
  NativeSyncCheckMode,
  NativeSyncCheckResult,
  NativeSyncCloudSnapshot,
  NativeSyncConfig,
  NativeSyncLocalSnapshot,
  NativeSyncScanMode,
} from "../types"
/**
 * 思源内置同步 S3 的只读检查
 *
 * 读取 window.siyuan.config.sync（不读密钥），调用内核只读接口：
 * - /api/repo/getCloudRepoSnapshots 取云端最新同步快照
 * - /api/repo/getRepoSnapshots 取本地快照，并用 repo/refs/latest 锁定「当前数据对应的快照」
 * - /api/repo/checkSnapshot（仅用户主动检查）判断本地是否还有未入库改动
 * 三者交叉判定「已同步 / 本地待上传 / 云端待下载 / 两端都有修改」；快照接口不可用时
 * 回退到工作区 data/ 最新修改时间比较。不触发同步上传/下载，不修改同步配置。
 *
 * 性能（O(变更数) 而非 O(文件数)）：
 * 检查期间用 fs.watch(recursive) 收集被碰过的路径，之后只 stat 这些路径。
 * 只有四种情况会走全量扫描 —— 会话首次检查（基线）、路径集合溢出、监听不可用、
 * 以及「用户主动检查」时对账到期（定时刷新不参与对账，否则刷新间隔 ≥ 对账间隔就退化成次次全扫）。
 * 全量扫描本身也是并发 stat + 阈值早退。checkSnapshot 需要读文件哈希，只在主动检查时调用。
 * 监听期间到达的事件不会丢：本次已 take 的路径由扫描结果覆盖，扫描过程中新到的
 * 事件留到下次检查再 stat（届时得到的是该文件的真实 mtime，结论依然准确）。
 */
import type { SnapshotInfo } from "@/api"
import { getCurrentScope, onScopeDispose, ref } from "vue"
import { createErrorLogGate, summarizeS3ErrorText } from "@/utils/s3/errorText"
import { getErrorMessage } from "@/utils/stringUtils"
import { getS3BackupInstance } from "../instance"
import { NATIVE_SYNC_PATH_FILTER } from "../modules/nativeSyncScope"
import { SYNC_PROVIDER_S3 } from "../types"
import {
  localizeBackupError,
  pickLatestByCreated,
  resolveNativeSyncVerdict,
} from "../utils"

/**
 * 全量对账间隔：监听可能漏事件（ReadDirectoryChangesW 缓冲区溢出 / inotify 句柄耗尽 /
 * 网络盘不产生事件），因此每隔这么久用一次全量扫描兜底，其余检查走增量。
 */
export const RECONCILE_INTERVAL_MS = 10 * 60 * 1000

/** 依赖注入：本地扫描与云端/本地快照列表均由编排层提供 */
export interface NativeSyncCheckDeps {
  getBackupManager: () => BackupManager | null
  /** 严格版云端快照列表（失败抛出，区分「无快照」与「读取失败」） */
  fetchCloudSnapshots: () => Promise<SnapshotInfo[]>
  /** 本地快照列表（失败抛出；用于和云端快照 ID 对比，失败时回退修改时间） */
  fetchLocalSnapshots: () => Promise<SnapshotInfo[]>
  /** 只读检查本地是否存在未入库改动（失败抛出；仅在用户主动检查时调用） */
  checkLocalChanged: () => Promise<boolean>
  i18n: Record<string, string>
}

/** 从渲染进程配置读取思源内置同步的 S3 信息（不读取 accessKey/secretKey） */
function readNativeSyncConfig(): NativeSyncConfig {
  try {
    const sync = window.siyuan?.config?.sync
    return {
      provider: typeof sync?.provider === "number" ? sync.provider : -1,
      enabled: Boolean(sync?.enabled),
      configured: Boolean(sync?.configured),
      endpoint: String(sync?.s3?.endpoint || "").trim(),
      bucket: String(sync?.s3?.bucket || "").trim(),
      synced: typeof sync?.synced === "number" ? sync.synced : 0,
      lastResult: typeof sync?.lastResult === "number" ? sync.lastResult : 0,
    }
  } catch {
    // window/globalThis 不可用（纯 Node 测试）
    return {
      provider: -1,
      enabled: false,
      configured: false,
      endpoint: "",
      bucket: "",
      synced: 0,
      lastResult: 0,
    }
  }
}

export function useNativeSyncCheck(deps: NativeSyncCheckDeps) {
  const nativeSyncConfig = ref<NativeSyncConfig>(readNativeSyncConfig())
  const isCheckingNativeSync = ref(false)
  const nativeSyncCheckResult = ref<NativeSyncCheckResult | null>(null)
  /** 后台轮询同一失败只记一次控制台警告；成功结论会 reset 闸门 */
  const failureLogGate = createErrorLogGate()
  /** 本地快照列表读取失败同样去重（成功读取后恢复） */
  const localSnapshotLogGate = createErrorLogGate()

  /** data/ 变更监听（面板常驻，关闭仅隐藏 ⇒ 监听在插件生命周期内持续有效） */
  let watcher: DataChangeWatcher | null = null
  /** 上次全量扫描完成时刻（0 表示本会话还没扫过，首次检查必然全量） */
  let lastFullScanAt = 0
  /** 上次全量扫描是否确实为空目录（增量零变更时判断 emptyWorkspace 的唯一依据） */
  let lastFullScanEmpty = false
  /** 上次尝试启动监听的时刻（启动失败时隔一个对账周期重试一次，不刷屏） */
  let lastWatcherAttemptAt = 0

  /** 重新读取思源同步配置（配置可能在面板打开期间被修改） */
  function refreshNativeSyncConfig(): void {
    nativeSyncConfig.value = readNativeSyncConfig()
  }

  /**
   * 懒创建监听器（dataPath 要等 BackupManager 就绪才拿得到）。
   * 工作区切换时重建 —— 旧 watcher 监听的是旧 data/。
   */
  function ensureWatcher(manager: BackupManager): DataChangeWatcher {
    if (watcher && watcher.root === manager.dataPath) {
      // 上次启动失败（目录尚未创建 / inotify 句柄耗尽）时，隔一个对账周期重试一次
      if (!watcher.active && Date.now() - lastWatcherAttemptAt >= RECONCILE_INTERVAL_MS) {
        lastWatcherAttemptAt = Date.now()
        watcher.start()
      }
      return watcher
    }
    watcher?.stop()
    watcher = manager.createDataChangeWatcher()
    lastWatcherAttemptAt = Date.now()
    watcher.start()
    return watcher
  }

  /** 停止监听并清空基线（面板卸载时调用，避免句柄泄漏） */
  function disposeWatcher(): void {
    watcher?.stop()
    watcher = null
    lastFullScanAt = 0
    lastFullScanEmpty = false
    lastWatcherAttemptAt = 0
  }

  /** 本地最新快照（失败返回 null，不阻断检查：结论回退到修改时间） */
  async function fetchLocalLatestSafe(manager: BackupManager): Promise<NativeSyncLocalSnapshot | null> {
    const latestId = await manager.getLatestLocalSnapshotId()
    try {
      const list = await deps.fetchLocalSnapshots()
      localSnapshotLogGate.reset()
      if (!latestId) {
        const latest = pickLatestByCreated(list)
        return latest
          ? {
              id: latest.id,
              created: latest.created ?? 0,
            }
          : null
      }
      // 只有 refs/latest 指向的索引代表当前数据（快照列表可能含已下载但未签出的云端索引）；
      // 它不一定出现在首页列表里（时钟回拨等），此时 created 记为 0，方向判断交由 checkSnapshot
      const matched = list.find((item) => item.id === latestId)
      return {
        id: latestId,
        created: matched?.created ?? 0,
      }
    } catch (err: unknown) {
      const detail = summarizeS3ErrorText(getErrorMessage(err)) || "unknown"
      if (localSnapshotLogGate.shouldLog(detail)) {
        console.warn("[S3备份] 读取本地快照列表失败，回退按修改时间判断:", detail)
      }
      // 列表接口不可用但 refs/latest 可读：仍可用 ID 相等做「已同步」的强判定
      return latestId
        ? {
            id: latestId,
            created: 0,
          }
        : null
    }
  }

  /**
   * 本地是否有未入库改动（官方 checkSnapshot）。
   * 仅用户主动检查时执行：它会读取文件内容做哈希，大工作区可能耗时数秒；
   * 状态栏定时刷新走轻量的快照 ID + 修改时间路径。
   */
  async function checkLocalChangedSafe(mode: NativeSyncCheckMode): Promise<boolean | null> {
    if (mode !== "manual") {
      return null
    }
    try {
      return await deps.checkLocalChanged()
    } catch (err: unknown) {
      console.warn("[S3备份] 检查本地快照差异失败，回退按修改时间判断:", summarizeS3ErrorText(getErrorMessage(err)) || "unknown")
      return null
    }
  }

  /** 写回面板状态并同步到思源底部状态栏（结论存插件实例，面板重挂载不丢） */
  function publishResult(result: NativeSyncCheckResult): void {
    nativeSyncCheckResult.value = result
    // 只有非失败结论才算恢复：清空后下一次失败可以重新记一条控制台警告
    if (result.status !== "failed") {
      failureLogGate.reset()
    }
    getS3BackupInstance()?.updateNativeSyncStatus(result)
  }

  /** 检查思源内置同步 S3 的云端最新快照与工作区最新修改 */
  async function checkNativeSync(mode: NativeSyncCheckMode = "manual"): Promise<void> {
    if (isCheckingNativeSync.value) {
      return
    }
    const config = readNativeSyncConfig()
    nativeSyncConfig.value = config
    if (config.provider !== SYNC_PROVIDER_S3) {
      publishResult({
        status: "notS3",
        config,
        workspace: null,
        cloud: null,
        local: null,
        localChanged: null,
        basis: "mtime",
        scan: "full",
        watcherActive: watcher?.active === true,
      })
      return
    }
    if (!config.endpoint || !config.bucket) {
      publishResult({
        status: "notConfigured",
        config,
        workspace: null,
        cloud: null,
        local: null,
        localChanged: null,
        basis: "mtime",
        scan: "full",
        watcherActive: watcher?.active === true,
      })
      return
    }
    const backupManager = deps.getBackupManager()
    if (!backupManager) {
      publishResult({
        status: "failed",
        config,
        workspace: null,
        cloud: null,
        local: null,
        localChanged: null,
        basis: "mtime",
        scan: "full",
        watcherActive: watcher?.active === true,
        error: deps.i18n.errManagerNotInitialized,
      })
      return
    }

    isCheckingNativeSync.value = true
    nativeSyncCheckResult.value = null
    try {
      const tracker = ensureWatcher(backupManager)

      // 云端快照先取：它的 created 既是比较基准，也是本地扫描的早退阈值
      const snapshots = await deps.fetchCloudSnapshots()
      const latest = pickLatestByCreated(snapshots)
      if (!latest) {
        publishResult({
          status: "noCloudSnapshot",
          config,
          workspace: null,
          cloud: null,
          local: null,
          localChanged: null,
          basis: "mtime",
          scan: "full",
          watcherActive: tracker.active,
        })
        return
      }
      const cloud: NativeSyncCloudSnapshot = {
        id: latest.id,
        created: latest.created ?? 0,
        systemName: latest.systemName || "",
        systemOS: latest.systemOS || "",
      }
      const cloudTimestamp = cloud.created > 0 ? cloud.created : null

      // 精确判定输入：本地最新快照 + 本地是否有未入库改动。
      // checkSnapshot 会先落盘待保存输入，必须排在「取变更批次 / 扫描」之前，
      // 这样它刷出的文件改动也能被本次扫描与监听批次覆盖。
      const localLatest = await fetchLocalLatestSafe(backupManager)
      const localChanged = await checkLocalChangedSafe(mode)

      // 先取走本次要核对的变更路径，再决定走增量还是全量
      const batch = tracker.takePending()
      // 对账只挂在「用户主动检查」上：状态栏定时刷新若也触发对账，
      // 刷新间隔一旦 ≥ 对账间隔就变成每次刷新都全扫，增量设计失效
      const reconcileDue = mode === "manual" && Date.now() - lastFullScanAt >= RECONCILE_INTERVAL_MS
      const needFullScan = !tracker.active
        || batch.overflow
        || lastFullScanAt === 0
        || reconcileDue

      let workspace: LatestDataScanResult | null = null
      let scan: NativeSyncScanMode = "full"
      if (needFullScan) {
        // 只统计思源会同步的文件（视图状态 / 本地配置 / 隐藏文件等不计入）
        workspace = await backupManager.scanLatestData({
          threshold: cloudTimestamp,
          pathFilter: NATIVE_SYNC_PATH_FILTER,
        })
        lastFullScanAt = Date.now()
        lastFullScanEmpty = !workspace.latest && workspace.fileCount === 0
      } else if (batch.paths.length > 0) {
        // 增量：只 stat 监听到的路径（通常个位数），不遍历目录
        workspace = await backupManager.statChangedPaths(batch.paths, batch.lastEventAt)
        scan = "incremental"
      } else {
        // 零变更：判定为已同步，无需任何文件系统操作
        scan = "incremental"
      }

      // 零变更（workspace=null）时用基线扫描的空目录结论；真实扫描到零文件则直接视为空
      const emptyWorkspace = workspace === null
        ? lastFullScanEmpty
        : workspace.latest === null && workspace.fileCount === 0 && lastFullScanEmpty

      const verdict = resolveNativeSyncVerdict({
        localSnapshot: localLatest,
        cloudSnapshot: cloud,
        localChanged,
        lastSyncedAt: config.synced > 0 ? config.synced : null,
        workspaceMtime: workspace?.latest?.mtime ?? null,
        emptyWorkspace,
      })
      publishResult({
        status: verdict.status,
        config,
        workspace,
        cloud,
        local: localLatest,
        localChanged,
        basis: verdict.basis,
        scan,
        watcherActive: tracker.active,
      })
    } catch (err: unknown) {
      const error = localizeBackupError(err, deps.i18n)
      publishResult({
        status: "failed",
        config,
        workspace: null,
        cloud: null,
        local: null,
        localChanged: null,
        basis: "mtime",
        scan: "full",
        watcherActive: watcher?.active === true,
        error,
      })
      const detail = summarizeS3ErrorText(getErrorMessage(err) || error)
      // 手动检查每次都记；后台定时刷新只在失败内容变化/恢复后再失败时记，避免刷屏
      if (mode === "manual" || failureLogGate.shouldLog(detail)) {
        console.warn("[S3备份] 思源同步 S3 检查失败:", detail)
      }
    } finally {
      isCheckingNativeSync.value = false
    }
  }

  // 面板卸载即停止监听（无作用域时跳过：纯 Node 测试不创建 Vue 作用域）
  if (getCurrentScope()) {
    onScopeDispose(disposeWatcher)
  }

  return {
    nativeSyncConfig,
    isCheckingNativeSync,
    nativeSyncCheckResult,
    refreshNativeSyncConfig,
    checkNativeSync,
  }
}
