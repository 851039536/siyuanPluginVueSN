import type {
  FeatureDrawerItem,
  StatusBarCategory,
} from "../types/index"
import type { FeatureCategoryMap } from "../types/storage"
import {
  describe,
  expect,
  it,
} from "vitest"
import {
  buildDrawerTabs,
  countCategoryMembers,
  DRAWER_GROUP_ALL,
  DRAWER_GROUP_MONITOR,
  filterDrawerItems,
} from "./featureDrawer"

function item(id: string, overrides: Partial<FeatureDrawerItem> = {}): FeatureDrawerItem {
  return {
    id,
    icon: "notePencil",
    color: "#000000",
    title: id,
    pinnable: true,
    ...overrides,
  }
}

const categories: StatusBarCategory[] = [
  {
    id: "c-tools",
    name: "工具",
  },
  {
    id: "c-notes",
    name: "笔记",
  },
]

const items: FeatureDrawerItem[] = [
  item("alpha", {
    title: "Alpha",
    categoryId: "c-tools",
  }),
  item("beta", {
    title: "Beta",
    categoryId: "c-notes",
  }),
  item("gamma", { title: "Gamma" }),
  item("monitor-cpu", {
    title: "CPU",
    monitor: true,
  }),
]

const assignment: FeatureCategoryMap = {
  alpha: "c-tools",
  beta: "c-notes",
}

describe("功能抽屉 Tab 与计数", () => {
  it("系统 Tab 永远在前，自定义分类按传入顺序追加", () => {
    expect(buildDrawerTabs(categories, {
      all: "全部",
      monitor: "监控",
    })).toEqual([
      {
        key: DRAWER_GROUP_ALL,
        label: "全部",
      },
      {
        key: DRAWER_GROUP_MONITOR,
        label: "监控",
      },
      {
        key: "c-tools",
        label: "工具",
      },
      {
        key: "c-notes",
        label: "笔记",
      },
    ])
  })

  it("成员计数只统计归属该分类的功能", () => {
    expect(countCategoryMembers(assignment, "c-tools")).toBe(1)
    expect(countCategoryMembers(assignment, "c-notes")).toBe(1)
  })
})

describe("功能抽屉过滤", () => {
  const base = {
    searchQuery: "",
    assignment,
    categories,
  }

  it.each([
    ["全部只显示未分类的非监控项", DRAWER_GROUP_ALL, ["gamma"]],
    ["监控只显示监控项", DRAWER_GROUP_MONITOR, ["monitor-cpu"]],
    ["自定义分类只显示归属该分类的非监控项", "c-tools", ["alpha"]],
    ["不存在或已删除的分类回退为空列表", "c-gone", []],
  ])("%s", (_name, activeGroup, expectedIds) => {
    expect(filterDrawerItems(items, {
      ...base,
      activeGroup,
    }).map((i) => i.id)).toEqual(expectedIds)
  })

  it("搜索忽略当前分类，同时匹配标题与归属分类名（大小写不敏感）", () => {
    const byTitle = filterDrawerItems(items, {
      ...base,
      activeGroup: "c-notes",
      searchQuery: "ALPHA",
    })
    expect(byTitle.map((i) => i.id)).toEqual(["alpha"])

    const byCategory = filterDrawerItems(items, {
      ...base,
      activeGroup: "c-notes",
      searchQuery: "工具",
    })
    expect(byCategory.map((i) => i.id)).toEqual(["alpha"])

    const byMonitor = filterDrawerItems(items, {
      ...base,
      activeGroup: DRAWER_GROUP_ALL,
      searchQuery: "cpu",
    })
    expect(byMonitor.map((i) => i.id)).toEqual(["monitor-cpu"])
  })

  it("搜索无命中返回空列表", () => {
    expect(filterDrawerItems(items, {
      ...base,
      activeGroup: DRAWER_GROUP_ALL,
      searchQuery: "zzz",
    })).toEqual([])
  })
})
