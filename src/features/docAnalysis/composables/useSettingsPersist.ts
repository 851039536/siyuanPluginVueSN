/**
 * 文档分析 - 统一设置保存编排（草稿 → 各持久化槽位，SQL 层配置变化触发重新分析）
 */
import type { Ref } from "vue"
import type {
  FilterOptions,
  HealthSettings,
  PlatformMeta,
  SettingsDraft,
  ViewSettings,
} from "../types/index"

/** useSettingsPersist 依赖注入（全部为已有状态与持久化方法） */
export interface UseSettingsPersistDeps {
  filterOptions: FilterOptions
  healthSettings: Ref<HealthSettings>
  duplicateNameFilter: Ref<string[]>
  viewSettings: Ref<ViewSettings>
  hasAnalyzed: Ref<boolean>
  /** 当前平台列表（用于变更判定） */
  getPlatforms: () => PlatformMeta[]
  saveOptions: () => Promise<unknown>
  saveViewSettings: (settings: ViewSettings) => Promise<boolean>
  savePlatformMeta: (meta: PlatformMeta[]) => Promise<boolean>
  analyze: () => void
}

/** 平台列表是否发生变化（JSON 序列化比对，顺序敏感） */
function platformsEqual(a: PlatformMeta[], b: PlatformMeta[]): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

/**
 * 设置持久化编排（须在组件 setup 中调用，所有状态由 deps 提供）
 */
export function useSettingsPersist(deps: UseSettingsPersistDeps) {
  /** 统一设置保存：一次性写入各持久化槽位，SQL 层配置变化时自动重新分析 */
  async function persistSettings(draft: SettingsDraft) {
    // 健康度（watch 自动持久化）；0B 排除书签在 SQL 层生效，变化需重新分析
    const excludeChanged =
      draft.zeroByteExcludeBookmarks.join("\u0000")
      !== deps.healthSettings.value.zeroByteExcludeBookmarks.join("\u0000")
    deps.healthSettings.value = {
      enabledDeductions: draft.enabledDeductions,
      zeroByteExcludeBookmarks: draft.zeroByteExcludeBookmarks,
    }

    // 重名排除（watch 自动持久化）
    deps.duplicateNameFilter.value = draft.duplicateNames

    // 视图偏好（隐藏零值，显式保存）
    const platformChanged = !platformsEqual(draft.platforms, deps.getPlatforms())
    deps.viewSettings.value = { hideZero: draft.hideZero }
    await deps.saveViewSettings(deps.viewSettings.value)

    // 平台管理（显式保存 + 变更需重新分析）
    await deps.savePlatformMeta(draft.platforms)

    // 默认笔记本/排序（显式保存）
    deps.filterOptions.notebookId = draft.notebookId
    deps.filterOptions.sortField = draft.sortField
    deps.filterOptions.sortOrder = draft.sortOrder
    await deps.saveOptions()

    // SQL 层配置（排除书签/平台）变化且已分析时自动重新分析
    if (deps.hasAnalyzed.value && (excludeChanged || platformChanged)) deps.analyze()
  }

  return { persistSettings }
}
