/**
 * fs.watch 路径判定纯函数
 *
 * 增量检查的输入全部来自 `fs.watch` 回调，平台差异（反斜杠 / Buffer / null）
 * 与安全校验（`..`、盘符、绝对路径）集中在此，供 DataChangeWatcher 与
 * backupScanner 的增量 stat 共用，避免两处各写一套规则。
 */

/**
 * 归一化监听回调的 filename。
 * - Windows 可能给反斜杠，统一为 `/`
 * - 部分平台会给 `Buffer`（或回调直接给 null）
 * - 去掉首尾斜杠；空串（= 整目录事件，无具体文件名）返回 null
 */
export function normalizeWatchPath(filename: unknown): string | null {
  let raw: string
  if (typeof filename === "string") {
    raw = filename
  } else if (filename instanceof Uint8Array) {
    // Buffer 走这里（Buffer 是 Uint8Array 子类），按 UTF-8 解码
    raw = new TextDecoder().decode(filename)
  } else {
    return null
  }
  const normalized = raw.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "")
  return normalized.length > 0 ? normalized : null
}

/**
 * 路径任一分段命中跳过目录（temp / .recycle / filesys_status_check）→ 该事件不参与比较。
 * 这些目录被内核周期性写入，若计入会让「本地有未同步修改」永久为真。
 */
export function hasSkippedSegment(relativePath: string, skipDirs: Set<string>): boolean {
  return relativePath.split("/").some((segment) => skipDirs.has(segment))
}

/**
 * 只接受 data/ 下的相对路径：拒绝空段、`..`、绝对路径与盘符。
 * `fs.watch` 给的是相对路径，但增量 stat 会把它拼到 data/ 之后再用，
 * 拼之前必须挡住能把路径带出工作区的写法（纵深防御，不是性能优化）。
 */
export function isSafeRelativePath(relativePath: string): boolean {
  if (!relativePath || /^[/\\]/.test(relativePath) || /^[a-zA-Z]:/.test(relativePath)) {
    return false
  }
  return relativePath.split(/[/\\]/).every((segment) => segment !== "" && segment !== "..")
}
