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
  saveHealthSettings: (settings: HealthSettings) => Promise<boolean>
  saveDuplicateNameFilter: (names: string[]) => Promise<boolean>
  analyze: () => Promise<unknown> | void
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
  async function persistSettings(draft: SettingsDraft): Promise<boolean> {
    // 健康度与重名排除也属于统一设置保存的一部分：先写入存储成功，再回写响应式状态
    const excludeChanged =
      draft.zeroByteExcludeBookmarks.join("\u0000")
      !== deps.healthSettings.value.zeroByteExcludeBookmarks.join("\u0000")
    const nextHealthSettings: HealthSettings = {
      enabledDeductions: draft.enabledDeductions,
      zeroByteExcludeBookmarks: draft.zeroByteExcludeBookmarks,
    }
    const nextDuplicateNames = [...draft.duplicateNames]
    if (!(await deps.saveHealthSettings(nextHealthSettings))) return false
    if (!(await deps.saveDuplicateNameFilter(nextDuplicateNames))) return false

    // 视图偏好（隐藏零值，显式保存；保存失败不关闭弹窗）
    const platformChanged = !platformsEqual(draft.platforms, deps.getPlatforms())
    const nextViewSettings = { hideZero: draft.hideZero }
    if (!(await deps.saveViewSettings(nextViewSettings))) return false

    // 平台管理（显式保存 + 变更需重新分析）
    if (!(await deps.savePlatformMeta(draft.platforms))) return false

    // 默认笔记本/排序（显式保存）
    const previousOptions = {
      notebookId: deps.filterOptions.notebookId,
      sortField: deps.filterOptions.sortField,
      sortOrder: deps.filterOptions.sortOrder,
    }
    deps.filterOptions.notebookId = draft.notebookId
    deps.filterOptions.sortField = draft.sortField
    deps.filterOptions.sortOrder = draft.sortOrder
    if (!(await deps.saveOptions())) {
      Object.assign(deps.filterOptions, previousOptions)
      return false
    }

    // 显式保存均已成功，回写设置状态；watch 若再触发也会写入同一份值
    deps.healthSettings.value = nextHealthSettings
    deps.duplicateNameFilter.value = nextDuplicateNames
    deps.viewSettings.value = nextViewSettings

    // SQL 层配置（排除书签/平台）变化且已分析时自动重新分析
    if (deps.hasAnalyzed.value && (excludeChanged || platformChanged)) await deps.analyze()
    return true
  }

  return { persistSettings }
}
