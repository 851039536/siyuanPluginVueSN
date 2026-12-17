/**
 * 提权助手 - 编辑后快捷方式重建预检（纯函数）
 *
 * 只计算目标路径、外部文件占用与需要用户确认的覆盖冲突，不读写文件。
 * 这样 UI 可以在调用 PowerShell 之前先让用户确认，并补齐其他工具的归属迁移。
 */
import type {
  ElevationTool,
  ShortcutLocation,
  ShortcutRecord,
} from "../types"
import {
  normalizeTargetPath,
  windowsDirname,
} from "./validation"

export interface ShortcutRebuildPlanItem {
  oldPath: string
  nextPath: string
  location: ShortcutLocation
  samePath: boolean
  existsOnDisk: boolean
  ownedByOtherToolId?: string
  needsConfirm: boolean
}

export interface ShortcutRebuildPlan {
  items: ShortcutRebuildPlanItem[]
  /** 所选位置是否尚无记录，需要在重建已有快捷方式之外再创建一条 */
  createAtLocation: boolean
  conflicts: ShortcutRebuildPlanItem[]
}

function joinShortcutDir(dir: string, fileName: string): string {
  if (!dir) return `${fileName}.lnk`
  return /[\\/]$/.test(dir) ? `${dir}${fileName}.lnk` : `${dir}\\${fileName}.lnk`
}

function locationMatches(
  record: ShortcutRecord,
  location: ShortcutLocation,
  customDir: string,
): boolean {
  if (record.location !== location) return false
  if (location !== "custom") return true
  const targetDir = normalizeTargetPath(customDir).toLowerCase()
  if (!targetDir) return false
  return windowsDirname(record.path).toLowerCase() === targetDir
}

/**
 * 规划编辑后的快捷方式重建。
 *
 * @param existingPaths 磁盘上已存在的路径集合（小写、完整路径）；未传则只按其他工具的记录判断冲突
 */
export function planShortcutRebuild(input: {
  records: readonly ShortcutRecord[]
  fileName: string
  toolId: string
  tools: readonly ElevationTool[]
  existingPaths?: ReadonlySet<string>
  location?: ShortcutLocation
  customDir?: string
}): ShortcutRebuildPlan {
  const items: ShortcutRebuildPlanItem[] = input.records.map((record) => {
    const dir = windowsDirname(record.path)
    const nextPath = joinShortcutDir(dir, input.fileName)
    const nextKey = nextPath.toLowerCase()
    const samePath = nextKey === record.path.toLowerCase()
    const owner = input.tools.find(
      (tool) => tool.id !== input.toolId
        && tool.shortcuts.some((shortcut) => shortcut.path.toLowerCase() === nextKey),
    )
    const existsOnDisk = input.existingPaths?.has(nextKey) ?? false
    const ownedByOtherToolId = owner?.id
    return {
      oldPath: record.path,
      nextPath,
      location: record.location,
      samePath,
      existsOnDisk,
      ...(ownedByOtherToolId ? { ownedByOtherToolId } : {}),
      needsConfirm: !!ownedByOtherToolId || (!samePath && existsOnDisk),
    }
  })

  const createAtLocation = input.location
    ? !input.records.some((record) => locationMatches(
        record,
        input.location as ShortcutLocation,
        input.customDir ?? "",
      ))
    : false

  return {
    items,
    createAtLocation,
    conflicts: items.filter((item) => item.needsConfirm),
  }
}
