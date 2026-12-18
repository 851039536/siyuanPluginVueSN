/**
 * S3 备份功能纯工具函数
 *
 * 不依赖 Vue 响应式的纯函数：数字补零、备份时间戳生成、
 * S3 对象 key 构建（含备份上传 key 归一化）、主机名获取（模块级缓存）、
 * 插件备份文件名判定、归档文件识别与惰性读取流创建、错误本地化与重试执行器。
 */
import type { Buffer } from "node:buffer"
import type {
  LatestCloudBackup,
  LatestCompareStatus,
  NativeSyncCheckBasis,
  NativeSyncCheckStatus,
  NativeSyncCloudSnapshot,
  NativeSyncLocalSnapshot,
  S3FileInfo,
} from "./types"
import {
  getNodeModules,
  getNodeStream,
} from "@/utils/nodeModules"
import { runWithRetries } from "@/utils/s3/concurrency"
import { summarizeS3ErrorText } from "@/utils/s3/errorText"
import { joinS3KeyPath } from "@/utils/s3/keys"
import { getErrorMessage } from "@/utils/stringUtils"
import {
  BACKUP_ERROR_KEYS,
  BackupError,
  DEFAULT_BACKUP_DIR,
  DEFAULT_NATIVE_SYNC_REFRESH_MINUTES,
  DEFAULT_S3_PREFIX,
  MSG_DESKTOP_ONLY,
  NATIVE_SYNC_REFRESH_OPTIONS,
  TRANSFER_MAX_RETRIES,
} from "./types"

// 并发池与主机名已提升至共享层，再导出保持模块内既有 import 零改动
export {
  getHostname,
  runWithConcurrency,
} from "@/utils/s3/concurrency"

// ========== 错误本地化与重试 ==========

/**
 * 把模块层异常转为可展示文案。
 * BackupError 按错误码取 i18n 文案并追加技术细节；其余异常沿用 getErrorMessage。
 * 所有「错误信息会进入 showMessage / 日志」的出口都应经过本函数。
 */
export function localizeBackupError(err: unknown, i18n: Record<string, string>): string {
  if (err instanceof BackupError) {
    const text = i18n[BACKUP_ERROR_KEYS[err.code]] || err.code
    return summarizeS3ErrorText(err.detail ? `${text}: ${err.detail}` : text)
  }
  return summarizeS3ErrorText(getErrorMessage(err))
}

/**
 * 通用重试执行器：任务成功返回 true，重试耗尽后返回 false（上传/删除/下载共用）。
 *  重试循环本身由共享层 runWithRetries 承担，此处只保留 s3Backup 的「警告 + 布尔出口」语义
 *  传入 onFailure 时由调用方接管警告输出（批处理场景聚合为一条），不再逐次 console.warn
 */
export async function withRetry(
  task: () => Promise<void>,
  failLabel: string,
  onFailure?: (error: unknown) => void,
): Promise<boolean> {
  const {
    ok,
    error,
  } = await runWithRetries(task)
  if (!ok) {
    if (onFailure) {
      // 批处理场景由调用方聚合后统一输出一行，避免每个文件各记一条
      onFailure(error)
    } else {
      console.warn(
        `[S3备份] ${failLabel}（已重试 ${TRANSFER_MAX_RETRIES} 次）`,
        summarizeS3ErrorText(getErrorMessage(error)) || "unknown",
      )
    }
  }
  return ok
}

/** 解析本地备份目录绝对路径（云端下载与本地列表共用；非桌面环境回退字符串拼接） */
export function resolveBackupDir(workspaceRoot: string, localBackupDir: string): string {
  const localDir = localBackupDir || DEFAULT_BACKUP_DIR
  const pathMod = getNodeModules()?.path
  return pathMod ? pathMod.join(workspaceRoot, localDir) : `${workspaceRoot}/${localDir}`
}

/** 本地备份列表识别的归档扩展名白名单 */
const ARCHIVE_EXTS = [".zip", ".7z", ".tar", ".tar.gz", ".tgz", ".tar.bz2", ".rar"]

/** 判断文件名是否为受支持的归档文件 */
export function isArchiveFile(name: string): boolean {
  return ARCHIVE_EXTS.some((ext) => name.toLowerCase().endsWith(ext))
}

/**
 * 创建惰性读取流：注册进 JSZip 时不打开文件描述符，
 * 待压缩阶段实际消费时才 open 底层文件，避免大量文件同时占用 fd 触发 EMFILE；
 * 返回类型显式携带 destroy 签名，供压缩中断时统一销毁兜底
 */
export function createLazyReadStream(fsRaw: any, filePath: string): NodeJS.ReadableStream & { destroy: (err?: Error) => void } {
  const streamMod = getNodeStream()
  if (!streamMod) {
    throw new TypeError(MSG_DESKTOP_ONLY)
  }
  let source: any = null
  const lazy: any = new streamMod.stream.Readable({
    read() {
      if (source) {
        source.resume()
        return
      }
      source = fsRaw.createReadStream(filePath)
      source.on("data", (chunk: Buffer) => {
        if (!lazy.push(chunk)) {
          source.pause()
        }
      })
      source.on("end", () => lazy.push(null))
      source.on("error", (err: Error) => lazy.destroy(err))
    },
    destroy(err: Error | null, callback: (e?: Error | null) => void) {
      source?.destroy()
      callback(err)
    },
  })
  return lazy
}

/** 数字补零（如 padNum(3) → "03"；仅模块内时间戳格式化使用，不对外导出） */
function padNum(n: number): string {
  return n.toString().padStart(2, "0")
}

/** 日期子文件夹命名规则（data-YYYYMMDD，捕获日期段） */
const DATA_DATE_DIR_RE = /^data-(\d{8})$/

/** 日期子目录内插件备份文件名（YYYYMMDD-HHmmss.zip） */
const PLUGIN_TIME_NAME_RE = /^\d{8}-\d{6}\.zip$/i

/** 取路径末段文件名（本地列表条目 name 可能含日期子目录，如 "data-20260707/xxx.zip"） */
export function getBaseName(name: string): string {
  return name.split("/").pop() || name
}

/** 判断是否为插件自动生成的备份文件（保留数清理只删除此类文件，用户手工归档不受影响） */
export function isPluginBackupFile(name: string): boolean {
  const segments = name.split("/")
  const base = segments[segments.length - 1] || name
  // 顶层归档：沿用历史判定（data- 前缀 + .zip）
  if (base.startsWith("data-") && base.toLowerCase().endsWith(".zip")) {
    return true
  }
  // 日期子目录内：文件名不带 data- 前缀，按插件时间戳命名 + 父目录为插件日期目录双重确认
  return segments.length >= 2
    && DATA_DATE_DIR_RE.test(segments[0])
    && PLUGIN_TIME_NAME_RE.test(base)
}

/** 生成备份时间戳（格式 YYYYMMDD-HHmmss） */
export function makeBackupTimestamp(d: Date = new Date()): string {
  return `${d.getFullYear()}${padNum(d.getMonth() + 1)}${padNum(d.getDate())}-${padNum(d.getHours())}${padNum(d.getMinutes())}${padNum(d.getSeconds())}`
}

/**
 * 构建 S3 对象 key
 * 将 prefix/sub/datePath/relativePath 多段拼接为规范 S3 key，
 * 自动 strip 首尾斜杠、过滤空段，避免产生 // 等无效前缀。
 * prefix/sub 为空时回退默认值（与历史行为一致）。
 *
 * 拼接原语已提升至 `@/utils/s3/keys`（密码箱云端备份共用同一规则）；默认值兜底属本功能业务。
 */
export function buildS3Key(prefix: string, sub: string, relativePath: string, datePath = ""): string {
  const base = joinS3KeyPath(prefix || DEFAULT_S3_PREFIX, sub || DEFAULT_BACKUP_DIR, datePath)
  const rel = relativePath.replace(/^\/+/, "")
  // 空相对路径保留尾部斜杠（列举前缀语义：`.../data-backup/` 不能退化为 `.../data-backup`，
  // 否则 `startsWith` 会命中同名前缀的兄弟目录）
  return rel ? `${base}/${rel}` : `${base}/`
}

// ========== 备份上传 key 归一化 ==========

/** 备份文件名内嵌日期段匹配（data-YYYYMMDD-HHmmss.zip） */
const DATA_DATE_IN_NAME_RE = /^data-(\d{8})-/

/** 备份归档相对路径拆解结果：datePath 为日期段（YYYYMMDD），baseName 为末段文件名 */
interface SplitRelativePath {
  datePath: string
  baseName: string
}

/**
 * 拆解备份归档相对路径为「日期段 + 文件名」
 * - 首段为 data-YYYYMMDD 日期子目录时以其为日期段（与本地目录语义一致）
 * - 否则从文件名 data-YYYYMMDD- 前缀提取（data-backup 顶层归档）
 * - 均无时回退 fallbackDate（今日，latestZip 场景文件名即当日）
 */
function splitBackupRelativePath(relativePath: string, fallbackDate: string): SplitRelativePath {
  const segments = relativePath.split("/")
  const baseName = segments[segments.length - 1] || relativePath
  if (segments.length >= 2) {
    const dirMatch = DATA_DATE_DIR_RE.exec(segments[0])
    if (dirMatch) {
      return {
        datePath: dirMatch[1],
        baseName,
      }
    }
  }
  const nameMatch = DATA_DATE_IN_NAME_RE.exec(baseName)
  return {
    datePath: nameMatch ? nameMatch[1] : fallbackDate,
    baseName,
  }
}

/**
 * 构建备份上传 S3 key（全量上传 / 手动上传共用，消除两套 key 规则）
 * 日期段取备份文件自身日期（日期子目录名或文件名内嵌日期），无则回退 fallbackDate；
 * useDateFolder 关闭时省略日期段，与本地目录语义一致（跨备份去重可命中）
 */
export function buildBackupUploadKey(
  prefix: string,
  sub: string,
  relativePath: string,
  useDateFolder: boolean,
  fallbackDate: string,
): string {
  const {
    datePath,
    baseName,
  } = splitBackupRelativePath(relativePath, fallbackDate)
  return buildS3Key(prefix, sub, baseName, useDateFolder ? datePath : "")
}

// ========== 工作区与云端最新备份对比 ==========

/** 备份文件名内嵌时间（data-YYYYMMDD-HHmmss.zip 或日期子目录内的 YYYYMMDD-HHmmss.zip） */
const BACKUP_NAME_TIME_RE = /^(?:data-)?(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})\.zip$/i

/**
 * 从本地列表名 / 云端对象 key 解析备份生成时间（本地时区 epoch 毫秒）。
 * 仅接受插件备份命名；无法解析返回 null。
 * 优先使用文件名而非 S3 LastModified：后者是上传时间，后传旧包会误判为「云端更新」。
 */
export function parseBackupTimestamp(nameOrKey: string): number | null {
  const segments = nameOrKey.replace(/\\/g, "/").split("/")
  const baseName = segments[segments.length - 1] || ""
  const match = BACKUP_NAME_TIME_RE.exec(baseName)
  if (!match) {
    return null
  }
  const [, year, month, day, hour, minute, second] = match
  const date = new Date(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour),
    Number(minute),
    Number(second),
  )
  const timestamp = date.getTime()
  // Date 会把 13 月 / 32 日等非法值自动进位，必须回读各字段确认原值未被改写
  if (
    Number.isNaN(timestamp)
    || date.getFullYear() !== Number(year)
    || date.getMonth() !== Number(month) - 1
    || date.getDate() !== Number(day)
    || date.getHours() !== Number(hour)
    || date.getMinutes() !== Number(minute)
    || date.getSeconds() !== Number(second)
  ) {
    return null
  }
  return timestamp
}

/**
 * 从云端列表选出最新备份。
 * 存在可解析文件名的标准备份时优先在标准备份中比较；全部无法解析时才回退对象上传时间，
 * 避免手工命名的对象用「上传时间」压过真正的备份生成时间。
 */
export function pickLatestCloudBackup(files: S3FileInfo[]): LatestCloudBackup | null {
  const candidates: LatestCloudBackup[] = []
  for (const file of files) {
    const byName = parseBackupTimestamp(file.key || file.name)
    if (byName !== null) {
      candidates.push({
        file,
        timestamp: byName,
        timeSource: "filename",
      })
      continue
    }
    if (file.timestamp === undefined || Number.isNaN(file.timestamp)) {
      continue
    }
    candidates.push({
      file,
      timestamp: file.timestamp,
      timeSource: "upload",
    })
  }

  const named = candidates.filter((c) => c.timeSource === "filename")
  const pool = named.length > 0 ? named : candidates
  return pool.reduce<LatestCloudBackup | null>((latest, current) => {
    return !latest || current.timestamp > latest.timestamp ? current : latest
  }, null)
}

/** 从快照列表选出 created 最大的条目（时间缺失或非法的条目跳过；供思源内置同步 S3 检查） */
export function pickLatestByCreated<T extends { created?: number }>(items: T[]): T | null {
  let latest: T | null = null
  let latestCreated = Number.NEGATIVE_INFINITY
  for (const item of items) {
    const created = item.created
    if (created === undefined || Number.isNaN(created) || created <= 0) {
      continue
    }
    if (created > latestCreated) {
      latest = item
      latestCreated = created
    }
  }
  return latest
}

/** 对比工作区最新修改时间与云端最新备份时间；null 分别表示无数据文件 / 无云端备份 */
export function compareLatestWithWorkspace(input: {
  workspaceMtime: number | null
  cloudTimestamp: number | null
}): LatestCompareStatus {
  if (input.cloudTimestamp === null) {
    return "noCloudBackup"
  }
  if (input.workspaceMtime === null) {
    return "emptyWorkspace"
  }
  return input.workspaceMtime > input.cloudTimestamp ? "workspaceNewer" : "cloudUpToDate"
}

// ========== 思源同步 S3：结论判定 ==========

/** 思源同步结论及其依据 */
export interface NativeSyncVerdict {
  status: NativeSyncCheckStatus
  basis: NativeSyncCheckBasis
}

/**
 * 思源同步结论判定（纯函数，便于覆盖矩阵）
 *
 * 优先使用快照索引：
 * 1. 本地最新快照 ID == 云端最新快照 ID ⇒ 没有未上传快照；再看 checkSnapshot 是否还有
 *    尚未入库的编辑（文件已改但内核还没建新快照）。
 * 2. ID 不同时，用 checkSnapshot 判断本地是否脏，方向比较统一以「本机上次成功同步时刻」
 *    （config.sync.synced，同机时钟）为基准，避免直接比较两台设备的快照时间：
 *    - 本地脏 + 云端快照晚于上次同步 ⇒ 两端都有改动（bothChanged）
 *    - 本地脏 + 云端未变动 ⇒ 本地待上传（workspaceNewer）
 *    - 本地干净 + 本地快照早于上次同步 ⇒ 云端待下载（cloudNewer）
 *    - 本地干净 + 本地快照晚于上次同步 ⇒ 上次上传失败，本地待上传
 * 3. checkSnapshot 未执行（后台刷新）或接口不可用时，回退到修改时间比较。
 */
export function resolveNativeSyncVerdict(input: {
  localSnapshot: NativeSyncLocalSnapshot | null
  cloudSnapshot: Pick<NativeSyncCloudSnapshot, "id" | "created"> | null
  /** true/false = checkSnapshot 结果；null = 未执行或不可用 */
  localChanged: boolean | null
  /** 本机上次成功同步时间（config.sync.synced，0 表示从未同步）；用于同机时钟对比 */
  lastSyncedAt: number | null
  workspaceMtime: number | null
  /** 全量扫描确认 data/ 下没有任何参与同步的文件 */
  emptyWorkspace: boolean
}): NativeSyncVerdict {
  const {
    localSnapshot,
    cloudSnapshot,
    localChanged,
    lastSyncedAt,
    workspaceMtime,
    emptyWorkspace,
  } = input
  const fallbackBasis: NativeSyncCheckBasis = localChanged === null ? "mtime" : "snapshot"

  if (emptyWorkspace && localChanged !== true) {
    // 注意：本地把文件全部删除时工作区扫描为空，但 checkSnapshot 已确认有删除改动，
    // 此时不能报「工作区无数据」，否则会掩盖待同步的删除
    return {
      status: "emptyWorkspace",
      basis: fallbackBasis,
    }
  }
  if (!cloudSnapshot) {
    return {
      status: "noCloudSnapshot",
      basis: fallbackBasis,
    }
  }

  const sameSnapshot = localSnapshot !== null && localSnapshot.id === cloudSnapshot.id
  if (sameSnapshot) {
    if (localChanged === true) {
      // 快照一致但本地还有没入库的编辑
      return {
        status: "workspaceNewer",
        basis: "snapshot",
      }
    }
    if (localChanged === null && workspaceMtime !== null && workspaceMtime > cloudSnapshot.created) {
      return {
        status: "workspaceNewer",
        basis: "mtime",
      }
    }
    return {
      status: "cloudUpToDate",
      basis: fallbackBasis,
    }
  }

  if (localChanged === true) {
    // 云端快照创建时间晚于本机上次成功同步 → 云端在本地之外也产生了新内容。
    // 两端比较都只用「本机成功同步时刻」这一同机时间基准，避免跨设备时钟偏差。
    const cloudMovedSinceSync = lastSyncedAt !== null && cloudSnapshot.created > lastSyncedAt
    return {
      status: cloudMovedSinceSync ? "bothChanged" : "workspaceNewer",
      basis: "snapshot",
    }
  }

  if (localChanged === false && localSnapshot !== null) {
    // 本地快照晚于本机上次成功同步 → 它还没被上传（上次同步失败 / 从未同步过）
    const localSnapshotUnpublished = lastSyncedAt === null
      || (localSnapshot.created > 0 && localSnapshot.created > lastSyncedAt)
    return {
      status: localSnapshotUnpublished ? "workspaceNewer" : "cloudNewer",
      basis: "snapshot",
    }
  }

  // 没有快照内容校验（或本地快照时间不可得）：回退到修改时间，再用快照时间区分下载方向
  if (workspaceMtime !== null && workspaceMtime > cloudSnapshot.created) {
    return {
      status: "workspaceNewer",
      basis: "mtime",
    }
  }
  if (localSnapshot !== null && localSnapshot.created > 0 && cloudSnapshot.created > localSnapshot.created) {
    return {
      status: "cloudNewer",
      basis: "mtime",
    }
  }
  return {
    status: "cloudUpToDate",
    basis: "mtime",
  }
}

// ========== 思源同步 S3：状态栏展示 ==========

/**
 * 检查结论 → 状态栏短文案的 i18n 键（null = 本会话尚未检查）。
 * 只给键不给文案：模块层零文案依赖，条目由视图层按自身分片组装。
 */
export function nativeSyncStatusLabelKey(status: NativeSyncCheckStatus | null): string {
  switch (status) {
    case "workspaceNewer":
      return "nativeSyncStatusWorkspaceNewer"
    case "cloudNewer":
      return "nativeSyncStatusCloudNewer"
    case "bothChanged":
      return "nativeSyncStatusBothChanged"
    case "cloudUpToDate":
      return "nativeSyncStatusCloudUpToDate"
    case "syncing":
      return "nativeSyncStatusSyncing"
    case "syncFailed":
      return "nativeSyncStatusSyncFailed"
    case "noCloudSnapshot":
      return "nativeSyncStatusNoCloudSnapshot"
    case "emptyWorkspace":
      return "nativeSyncStatusEmptyWorkspace"
    case "notS3":
      return "nativeSyncStatusNotS3"
    case "notConfigured":
      return "nativeSyncStatusNotConfigured"
    case "failed":
      return "nativeSyncStatusFailed"
    default:
      return "nativeSyncStatusUnknown"
  }
}

/**
 * 检查结论 → 状态栏图标（离线 mdi 名）。
 * 状态栏不显示文字，靠「图标形状 + 颜色」表达：云勾=已同步、云上传=待上传、
 * 云问号=无快照、云断开=无数据/非 S3、警告=检查失败、空心云=未检查。
 * 全部取自离线预加载的 mdi 集合（`getIconHTML` 只认 mdi），无网络请求。
 */
export function nativeSyncStatusIconName(status: NativeSyncCheckStatus | null): string {
  switch (status) {
    case "cloudUpToDate":
      return "mdi:cloud-check"
    case "workspaceNewer":
      return "mdi:cloud-upload"
    case "cloudNewer":
      return "mdi:cloud-download"
    case "bothChanged":
      return "mdi:cloud-sync"
    case "syncing":
      return "mdi:cloud-sync-outline"
    case "syncFailed":
      return "mdi:cloud-alert"
    case "noCloudSnapshot":
      return "mdi:cloud-question"
    case "emptyWorkspace":
    case "notS3":
    case "notConfigured":
      return "mdi:cloud-off-outline"
    case "failed":
      return "mdi:alert-circle"
    default:
      return "mdi:cloud-outline"
  }
}

/**
 * 校验并归一化状态栏刷新间隔。
 * 只接受白名单档位：旧数据、手改存储、NaN 一律回退默认值
 * （非法值会让定时器跑在 0 或负数上，等于每秒一次检查）。
 */
export function normalizeNativeSyncRefreshMinutes(value: number): number {
  const candidates = NATIVE_SYNC_REFRESH_OPTIONS as readonly number[]
  return Number.isFinite(value) && candidates.includes(value)
    ? value
    : DEFAULT_NATIVE_SYNC_REFRESH_MINUTES
}
