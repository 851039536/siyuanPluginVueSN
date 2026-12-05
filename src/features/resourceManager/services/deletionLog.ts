// 删除审计日志：以批次为单位记录回收站删除（路径/体积/引用数），FIFO 保留最近 N 批。
//
// 物理文件已移入系统回收站，Electron 无法程序化还原，因此这里只做「可追溯」：
// 让用户能看到删了什么、释放了多少空间，并复制待恢复清单去回收站手动还原。

import type { Plugin } from "siyuan"
import type { DeletionBatch } from "../types"
import { PluginStorage } from "@/utils/pluginStorage"

const STORAGE_KEY = "resource-manager-deletion-history"

/** 历史批次数上限（再老的记录价值低且会撑大存储） */
export const MAX_DELETION_BATCHES = 20

/** 类型守卫：过滤历史遗留/损坏结构，避免渲染时读空字段崩溃 */
function isDeletionBatch(value: unknown): value is DeletionBatch {
  if (!value || typeof value !== "object") return false
  const batch = value as Record<string, unknown>
  return typeof batch.id === "string"
    && typeof batch.at === "number"
    && Array.isArray(batch.items)
}

/** 读取全部审计批次（最新在前） */
export async function loadDeletionBatches(plugin: Plugin): Promise<DeletionBatch[]> {
  try {
    const storage = new PluginStorage(plugin)
    const saved = await storage.load<DeletionBatch[]>(STORAGE_KEY)
    if (!Array.isArray(saved)) return []
    return saved.filter(isDeletionBatch).slice(0, MAX_DELETION_BATCHES)
  }
  catch (e: unknown) {
    console.error("[resourceManager] 读取删除历史失败:", e)
    return []
  }
}

/** 追加一条批次（自动裁剪到上限），返回落库后的批次 */
export async function appendDeletionBatch(
  plugin: Plugin,
  batch: Omit<DeletionBatch, "id" | "at">,
): Promise<DeletionBatch> {
  const record: DeletionBatch = {
    ...batch,
    id: `rm_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    at: Date.now(),
  }
  const history = await loadDeletionBatches(plugin)
  const next = [record, ...history].slice(0, MAX_DELETION_BATCHES)
  try {
    const storage = new PluginStorage(plugin)
    await storage.save(STORAGE_KEY, next)
  }
  catch (e: unknown) {
    // 日志写入失败不应阻断删除结果反馈
    console.error("[resourceManager] 保存删除历史失败:", e)
  }
  return record
}

/** 清空审计历史 */
export async function clearDeletionBatches(plugin: Plugin): Promise<void> {
  try {
    const storage = new PluginStorage(plugin)
    await storage.remove(STORAGE_KEY)
  }
  catch (e: unknown) {
    console.error("[resourceManager] 清空删除历史失败:", e)
  }
}
