/**
 * S3 文件管理器内存剪贴板
 *
 * 只保存条目元数据快照（不写系统剪贴板、不持文件内容、不落盘）。
 * 生命周期由面板宿主控制：目录导航保留，切换连接/浏览范围或卸载时清空。
 */
import { computed, shallowRef } from "vue"
import type { S3Entry } from "../types"

export function useS3Clipboard() {
  /** 冻结后的条目快照；后续列表刷新不会改写它 */
  const clipboardEntries = shallowRef<readonly S3Entry[]>([])

  const clipboardCount = computed(() => clipboardEntries.value.length)
  const hasClipboard = computed(() => clipboardEntries.value.length > 0)

  /** 从当前选中项取得不可变快照；调用方负责先判断非空 */
  function capture(entries: readonly S3Entry[]): void {
    clipboardEntries.value = Object.freeze(
      entries.map((entry) => Object.freeze({
        name: entry.name,
        key: entry.key,
        isFolder: entry.isFolder,
        size: entry.size,
        lastModified: entry.lastModified,
        timestamp: entry.timestamp,
      })),
    )
  }

  function clear(): void {
    clipboardEntries.value = Object.freeze([])
  }

  return {
    clipboardEntries,
    clipboardCount,
    hasClipboard,
    capture,
    clear,
  }
}
