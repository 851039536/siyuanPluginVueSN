/**
 * RSS 设置/分组操作组合式函数 — 字体、分组、排序、过滤
 */
import type { Ref } from "vue"
import { showMessage } from "siyuan"
import type {
  RssFeed,
  RssSettings,
} from "../types"
import { clampNumber } from "../utils/settings"
import { reportOperation } from "@/utils/operationLog"

export interface SettingsOpsDeps {
  settings: Ref<RssSettings>
  feeds: Ref<RssFeed[]>
  collapsedGroups: Ref<Set<string>>
  currentGroupFilter: Ref<string>
  saveData: () => Promise<boolean>
  saveSettings: (settings: RssSettings) => Promise<boolean>
  startAutoRefresh: () => void
  i18n: Record<string, string>
}

export function useSettingsOps(deps: SettingsOpsDeps) {
  const {
    settings,
    feeds,
    collapsedGroups,
    currentGroupFilter,
    saveData,
    saveSettings,
    startAutoRefresh,
    i18n,
  } = deps

  /**
   * 增大/减小字体
   */
  function changeDetailFontSize(delta: number) {
    const current = settings.value.detailFontSize
    const newSize = Math.max(12, Math.min(24, current + delta))
    if (newSize !== current) {
      settings.value.detailFontSize = newSize
      void saveSettings(settings.value)
    }
  }

  /**
   * 更新订阅源分组
   */
  async function updateFeedGroup(feedId: string, group: string) {
    const feed = feeds.value.find((f) => f.id === feedId)
    if (feed) {
      feed.group = group
      const saved = await saveData()
      reportOperation({
        module: "rssReader",
        action: "feed.group",
        title: i18n.logFeedGroup || "",
        target: feed.title,
      }, saved ? { outcome: "success" } : { outcome: "failed", error: i18n.logSaveFailed || "" })
    }
  }

  /**
   * 更新设置（含范围/枚举校验，自动刷新间隔变更后立即重设定时器）
   */
  async function updateSettings(newSettings: Partial<RssSettings>) {
    if (typeof newSettings.refreshInterval === "number") {
      newSettings.refreshInterval = clampNumber(newSettings.refreshInterval, 0, 1440, settings.value.refreshInterval)
    }
    if (typeof newSettings.maxItemsPerFeed === "number") {
      newSettings.maxItemsPerFeed = clampNumber(newSettings.maxItemsPerFeed, 10, 500, settings.value.maxItemsPerFeed)
    }
    if (newSettings.sortOrder !== undefined
      && newSettings.sortOrder !== "newest"
      && newSettings.sortOrder !== "oldest") {
      newSettings.sortOrder = settings.value.sortOrder
    }
    Object.assign(settings.value, newSettings)
    if (typeof newSettings.refreshInterval === "number") {
      startAutoRefresh()
    }
    const saved = await saveSettings(settings.value)
    reportOperation({
      module: "rssReader",
      action: "settings.save",
      title: i18n.logSettingsSave || "",
      facts: [
        { label: i18n.logSettingAutoRefresh || "", value: String(settings.value.refreshInterval) },
        { label: i18n.logSettingMaxItems || "", value: String(settings.value.maxItemsPerFeed) },
        {
          label: i18n.logSettingSort || "",
          value: settings.value.sortOrder === "newest"
            ? (i18n.newestFirst || "")
            : (i18n.oldestFirst || ""),
        },
      ],
    }, saved ? { outcome: "success" } : { outcome: "failed", error: i18n.logSaveFailed || "" })
  }

  /**
   * 重命名分组
   */
  async function renameGroup(oldName: string, newName: string) {
    if (!oldName || !newName.trim() || oldName === newName.trim()) return
    const trimmed = newName.trim()
    let affected = 0
    for (const feed of feeds.value) {
      if (feed.group === oldName) {
        feed.group = trimmed
        affected += 1
      }
    }
    if (collapsedGroups.value.has(oldName)) {
      collapsedGroups.value.delete(oldName)
      collapsedGroups.value.add(trimmed)
    }
    if (currentGroupFilter.value === oldName) {
      currentGroupFilter.value = trimmed
    }
    const saved = await saveData()
    reportOperation({
      module: "rssReader",
      action: "group.rename",
      title: i18n.logGroupRename || "",
      target: `${oldName} → ${trimmed}`,
      facts: [{ label: i18n.logAffectedFeeds || "", value: String(affected) }],
    }, saved ? { outcome: "success" } : { outcome: "failed", error: i18n.logSaveFailed || "" })
    showMessage(`${i18n.groupRenamedTo}: ${trimmed}`, 2000, "info")
  }

  return {
    changeDetailFontSize,
    updateFeedGroup,
    updateSettings,
    renameGroup,
  }
}
