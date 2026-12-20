/**
 * 功能抽屉的纯数据逻辑：Tab 生成、搜索与分类过滤、成员计数。
 * 不依赖组件实例，便于单测锁定交互语义。
 */
import type {
  FeatureDrawerItem,
  StatusBarCategory,
} from "../types/index"
import type { FeatureCategoryMap } from "../types/storage"

/** 系统「全部」Tab 的保留键（自定义分类 id 不会取此值） */
export const DRAWER_GROUP_ALL = "__all__"
/** 系统「监控」Tab 的保留键 */
export const DRAWER_GROUP_MONITOR = "__monitor__"

export interface FeatureDrawerTab {
  key: string
  label: string
}

export interface DrawerTabLabels {
  all: string
  monitor: string
}

export interface DrawerFilterContext {
  searchQuery: string
  activeGroup: string
  assignment: FeatureCategoryMap
  categories: StatusBarCategory[]
}

/** Tab 栏：系统 Tab（全部 / 监控）+ 动态自定义分类 */
export function buildDrawerTabs(
  categories: StatusBarCategory[],
  labels: DrawerTabLabels,
): FeatureDrawerTab[] {
  return [
    {
      key: DRAWER_GROUP_ALL,
      label: labels.all,
    },
    {
      key: DRAWER_GROUP_MONITOR,
      label: labels.monitor,
    },
    ...categories.map((c) => ({
      key: c.id,
      label: c.name,
    })),
  ]
}

/** 某个分类下的功能数量 */
export function countCategoryMembers(assignment: FeatureCategoryMap, categoryId: string): number {
  return Object.values(assignment).filter((cid) => cid === categoryId).length
}

/**
 * 按搜索词与当前 Tab 过滤功能项。
 *
 * - 搜索模式：忽略分类，匹配标题或归属分类名
 * - 非搜索：监控项只进「监控」；已分类项不再进「全部」；自定义分类只显示归属该分类的非监控项
 */
export function filterDrawerItems(
  items: FeatureDrawerItem[],
  context: DrawerFilterContext,
): FeatureDrawerItem[] {
  const {
    searchQuery,
    activeGroup,
    assignment,
    categories,
  } = context
  const isMonitor = (item: FeatureDrawerItem): boolean => item.monitor === true

  if (searchQuery) {
    const q = searchQuery.toLowerCase()
    const categoryNames = new Map(categories.map((c) => [c.id, c.name]))
    return items.filter((item) => {
      const categoryName = item.categoryId ? (categoryNames.get(item.categoryId) ?? "") : ""
      return item.title.toLowerCase().includes(q)
        || categoryName.toLowerCase().includes(q)
    })
  }

  if (activeGroup === DRAWER_GROUP_MONITOR) {
    return items.filter(isMonitor)
  }
  if (activeGroup === DRAWER_GROUP_ALL) {
    return items.filter((item) => !isMonitor(item) && !assignment[item.id])
  }
  return items.filter((item) => !isMonitor(item) && assignment[item.id] === activeGroup)
}
