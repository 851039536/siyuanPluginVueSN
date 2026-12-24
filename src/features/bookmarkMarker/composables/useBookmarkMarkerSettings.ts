// 书签标记 — 设置状态 composable（Vue 组件用）

import type { Plugin } from "siyuan"
import type { BookmarkRule } from "../types"
import { reportOperation } from "@/utils/operationLog"
import {
  onMounted,
  ref,
} from "vue"
import {
  BookmarkMarkerStorage,
  DEFAULT_BOOKMARK_MARKER_SETTINGS,
} from "../types/storage"
import { normalizeRules } from "../utils"

export function useBookmarkMarkerSettings(plugin?: Plugin) {
  // 面板在无 plugin 实例时不具备持久化能力，读写均静默跳过（形状与返回值保持不变）
  const storage = plugin ? new BookmarkMarkerStorage(plugin) : null
  // 与 BookmarkMarkerManager 一致：兼容扁平与嵌套两种 i18n 合并结构
  const i18n = (
    (plugin?.i18n as unknown as { bookmarkMarker?: Record<string, string> })?.bookmarkMarker
    ?? plugin?.i18n
    ?? {}
  ) as Record<string, string>

  const enableBookmarkMarker = ref(true)
  // 深拷贝默认规则，避免面板编辑时污染 DEFAULT 常量本体
  const rules = ref<BookmarkRule[]>(structuredClone(DEFAULT_BOOKMARK_MARKER_SETTINGS.rules))
  const updateInterval = ref(DEFAULT_BOOKMARK_MARKER_SETTINGS.updateInterval.toString())

  async function load(): Promise<void> {
    if (!storage) return
    try {
      const data = await storage.settings.loadOrDefault()
      enableBookmarkMarker.value = data.enableBookmarkMarker
      rules.value = data.rules?.length
        ? normalizeRules(data.rules)
        : structuredClone(DEFAULT_BOOKMARK_MARKER_SETTINGS.rules)
      updateInterval.value = data.updateInterval.toString()
    } catch (e) {
      console.error("加载书签标记设置失败:", e)
    }
  }

  async function save(): Promise<void> {
    if (!storage) return
    const payload = {
      enableBookmarkMarker: enableBookmarkMarker.value,
      rules: rules.value,
      updateInterval: Number(updateInterval.value),
    }
    // 一次保存调用（规则提交/开关/间隔）记一条：只记规则数量，不记书签名、颜色等规则内容
    const spec = {
      module: "bookmarkMarker" as const,
      action: "settings.save",
      title: i18n.logBookmarkSaveSettings || "保存书签标记设置",
      facts: [{
        label: i18n.logBookmarkRuleCount || "规则数",
        value: String(payload.rules.length),
      }],
    }
    const safeError = i18n.logBookmarkSaveFailed || "保存书签标记设置失败"
    const startedAt = Date.now()
    try {
      const saved = await storage.settings.save(payload)
      reportOperation(spec, {
        outcome: saved === false ? "failed" : "success",
        error: saved === false ? safeError : undefined,
        durationMs: Date.now() - startedAt,
      })
    } catch (e) {
      console.error("保存书签标记设置失败:", e)
      reportOperation(spec, {
        outcome: "failed",
        error: safeError,
        durationMs: Date.now() - startedAt,
      })
    }
  }

  onMounted(async () => {
    await load()
  })

  return {
    enableBookmarkMarker,
    rules,
    updateInterval,
    load,
    save,
  }
}
