/**
 * 文档分析功能 - 存储实例共享（同一 Plugin 复用同一组 TypedStorage 槽位）
 *
 * 避免 useDocAnalysis 与 PublishPanel 各自 new 一份存储：两处实例的缓存互不可见，
 * 会导致推广配置等槽位读写不同步。
 */
import type { Plugin } from "siyuan"
import { DocAnalysisStorage } from "../types/storage"

const storageCache = new WeakMap<Plugin, DocAnalysisStorage>()

/** 获取（并缓存）插件级文档分析存储实例 */
export function getDocAnalysisStorage(plugin: Plugin): DocAnalysisStorage {
  let storage = storageCache.get(plugin)
  if (!storage) {
    storage = new DocAnalysisStorage(plugin)
    storageCache.set(plugin, storage)
  }
  return storage
}
