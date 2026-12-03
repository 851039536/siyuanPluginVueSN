/**
 * 思源内置同步的作用范围（与官方实现对齐的纯函数）
 *
 * 对齐依据：
 * - `kernel/model/sync_ignore.go` 的 `syncPathFilter`：跳过隐藏目录/隐藏文件、`*.tmp`、
 *   `filesys_status_check`、`storage/local.json`、`recent-doc.json`、`ref-used.json`
 * - `kernel/model/sync.go` 的默认忽略规则：`/.siyuan/conf.json`、`/storage/view-state.json`
 * - `dejavu` 的 `IgnorePath`：忽略点号开头的目录（`.siyuan` 仅放行以读取 syncignore）
 *
 * 这些路径内核会频繁写入（打开文档、切标签、滚动画布都会改视图状态），
 * 但思源同步从不携带它们。只读检查若把它们计入「本地最新修改时间」，
 * 即使刚同步完也会一直显示「本地有未同步修改」。
 */
import { SKIP_DIRS } from "./backupScanner"

/** 与备份扫描共用的跳过目录（临时目录 / 回收站 / 内核健康检查） */
const SKIP_DIR_SET: ReadonlySet<string> = new Set(SKIP_DIRS)

/** 官方明确排除的本机文件（仅当前设备使用，不参与数据同步） */
const LOCAL_ONLY_FILES: ReadonlySet<string> = new Set([
  "storage/local.json",
  "storage/recent-doc.json",
  "storage/ref-used.json",
  "storage/view-state.json",
])

/** 视图状态损坏后的备份文件（官方按 `view-state-corrupted-*.json` 通配排除） */
const VIEW_STATE_CORRUPTED_RE = /^storage\/view-state-corrupted-.*\.json$/

/** 同步忽略规则文件本身会随仓库同步，是 `.siyuan` 下唯一的同步内容 */
const SYNC_IGNORE_FILE = ".siyuan/syncignore"

/**
 * 目录是否跳过递归。
 * `.siyuan` 根目录需要进入一次（以便识别 `syncignore`），其子目录全部跳过。
 */
export function isIgnoredNativeSyncDir(relativePath: string): boolean {
  const segments = relativePath.split("/")
  const name = segments[segments.length - 1] || ""
  if (SKIP_DIR_SET.has(name)) {
    return true
  }
  if (relativePath === ".siyuan") {
    return false
  }
  // 其余点号目录（含 .siyuan 下的子目录）都不属于同步范围
  return name.startsWith(".") || segments.includes(".siyuan")
}

/** 文件是否属于思源同步范围（只有这些文件参与「本地 vs 云端」比较） */
export function isRelevantNativeSyncFile(relativePath: string): boolean {
  const segments = relativePath.split("/")
  const name = segments[segments.length - 1] || ""
  if (!name || name.startsWith(".") || name.endsWith(".tmp")) {
    return false
  }
  if (segments.some((segment) => SKIP_DIR_SET.has(segment))) {
    return false
  }
  // 隐藏目录下的路径同样不属于同步范围（增量路径不经过目录过滤，需在此拦截）；
  // 仅放行 `.siyuan` 根目录，以便识别 syncignore
  const hasHiddenSegment = segments.some((segment, index) => {
    if (index === 0 && segment === ".siyuan") {
      return false
    }
    return segment.startsWith(".")
  })
  if (hasHiddenSegment) {
    return false
  }
  if (segments.includes(".siyuan")) {
    return relativePath === SYNC_IGNORE_FILE
  }
  if (LOCAL_ONLY_FILES.has(relativePath)) {
    return false
  }
  return !VIEW_STATE_CORRUPTED_RE.test(relativePath)
}

/**
 * 全量扫描过滤器。
 * 只用于「思源同步 S3」检查；插件自身备份 / 备份对比仍扫描完整 data/，
 * 避免改变既有备份语义。
 */
export const NATIVE_SYNC_PATH_FILTER = {
  isIgnoredDir: isIgnoredNativeSyncDir,
  isRelevantFile: isRelevantNativeSyncFile,
}
