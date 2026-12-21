// 扫描导入的纯函数：多扫描目录的清洗、去重（无响应式 / 无 Node 依赖）
import { normalizePathForDedup } from "./project"

/**
 * 归一化扫描目录列表：trim 后去掉空行，按文件系统去重口径（大小写、斜杠、末尾斜杠）
 * 去重并保留首次出现顺序。
 *
 * 弹窗允许多行路径，其中空行只表示「还没填」，不是当前目录，也不应落盘；
 * 同一目录重复填写一次扫描即可，去重放在这里避免各入口各写一套。
 */
export function normalizeScanDirs(dirs: readonly string[]): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const raw of dirs) {
    const dir = raw.trim()
    if (!dir) continue
    const key = normalizePathForDedup(dir)
    if (seen.has(key)) continue
    seen.add(key)
    result.push(dir)
  }
  return result
}

/**
 * 读取持久化的扫描目录：新版多路径槽优先；新槽为空时回退旧版单路径槽，
 * 保证升级后首次打开导入弹窗仍能预填上次用过的目录。
 */
export function resolveSavedScanDirs(saved: readonly string[], legacy: string): string[] {
  const current = normalizeScanDirs(saved)
  return current.length > 0 ? current : normalizeScanDirs([legacy])
}
