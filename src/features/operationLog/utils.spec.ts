import type { FeatureMeta } from "@/features/config"
import type { OperationLogEntry } from "@/utils/operationLog"
import { describe, expect, it } from "vitest"
import { queryOperationLog } from "@/utils/operationLog/query"
import {
  buildModuleOptions,
  fillTemplate,
  formatDuration,
  formatLocalDateTime,
  resolveI18nPath,
  resolveModuleLabel,
  resolveTimeRange,
  toDomIdPart,
} from "./utils"

function entry(id: string, at: number, module: OperationLogEntry["module"] = "resourceManager"): OperationLogEntry {
  return {
    v: 1,
    id,
    at,
    module,
    action: "resource.delete",
    title: "删除资源",
    outcome: "success",
    trigger: "user",
  }
}

const FEATURES: FeatureMeta[] = [
  { id: "alpha", defaultTitle: "甲功能", defaultDesc: "" },
  { id: "beta", defaultTitle: "乙功能", defaultDesc: "" },
]

describe("operationLog 页面时间范围", () => {
  const now = new Date(2026, 11, 24, 15, 30, 45, 123).getTime()
  const todayStart = new Date(2026, 11, 24, 0, 0, 0, 0).getTime()
  const tomorrowStart = new Date(2026, 11, 25, 0, 0, 0, 0).getTime()

  it("today 从本地零点到今天结束（不含次日零点）", () => {
    expect(resolveTimeRange("today", now)).toEqual({ from: todayStart, to: tomorrowStart })
  })

  it("7d / 30d 以本地自然日为准，含今天", () => {
    expect(resolveTimeRange("7d", now)).toEqual({
      from: new Date(2026, 11, 18, 0, 0, 0, 0).getTime(),
      to: tomorrowStart,
    })
    expect(resolveTimeRange("30d", now)).toEqual({
      from: new Date(2026, 10, 25, 0, 0, 0, 0).getTime(),
      to: tomorrowStart,
    })
  })

  it("all 不附加时间边界；非法输入回退为不限制", () => {
    expect(resolveTimeRange("all", now)).toEqual({})
    expect(resolveTimeRange("today", Number.NaN)).toEqual({})
  })

  it("与共享查询组合时：from 含边界、to 不含边界、次日零点归入新的一天", () => {
    const before7d = new Date(2026, 11, 18, 0, 0, 0, 0).getTime() - 1
    const from7d = new Date(2026, 11, 18, 0, 0, 0, 0).getTime()
    const nextDay = tomorrowStart
    const entries = [
      entry("before7d", before7d),
      entry("from7d", from7d),
      entry("today-late", new Date(2026, 11, 24, 23, 59, 59, 999).getTime()),
      entry("tomorrow", nextDay),
    ]
    const last7 = queryOperationLog(entries, resolveTimeRange("7d", now))
    expect(last7.entries.map(item => item.id)).toEqual(["today-late", "from7d"])
    expect(last7.total).toBe(2)

    const today = queryOperationLog(entries, resolveTimeRange("today", now))
    expect(today.entries.map(item => item.id)).toEqual(["today-late"])
  })
})

describe("operationLog 页面展示格式化", () => {
  it("本地时间格式化为 YYYY-MM-DD HH:mm:ss（24 小时制、补零）", () => {
    expect(formatLocalDateTime(new Date(2026, 0, 2, 3, 4, 5).getTime())).toBe("2026-01-02 03:04:05")
    expect(formatLocalDateTime(new Date(2026, 11, 24, 23, 59, 59).getTime())).toBe("2026-12-24 23:59:59")
  })

  it("非法时间回退占位符", () => {
    expect(formatLocalDateTime(Number.NaN)).toBe("—")
    expect(formatLocalDateTime(1e20)).toBe("—")
  })

  it("耗时不足 1 秒显示毫秒，其余显示秒", () => {
    expect(formatDuration(undefined)).toBe("—")
    expect(formatDuration(0)).toBe("0 ms")
    expect(formatDuration(999)).toBe("999 ms")
    expect(formatDuration(1000)).toBe("1.00 s")
    expect(formatDuration(1520)).toBe("1.52 s")
    expect(formatDuration(Number.NaN)).toBe("—")
    expect(formatDuration(-1)).toBe("—")
  })

  it("模板替换支持多条占位符、0 值，未提供的占位符原样保留", () => {
    expect(fillTemplate("保留 {retained} 条 · 当前命中 {matched} 条", { retained: 3, matched: 0 }))
      .toBe("保留 3 条 · 当前命中 0 条")
    expect(fillTemplate("有 {count} 条记录", { count: 12 })).toBe("有 12 条记录")
    expect(fillTemplate("跳过 {count} 行，共 {total} 行", { count: 2 })).toBe("跳过 2 行，共 {total} 行")
    expect(fillTemplate("", { count: 1 })).toBe("")
  })

  it("记录 id 安全转换为 DOM id 片段", () => {
    expect(toDomIdPart("abc-123_XYZ")).toBe("abc-123_XYZ")
    expect(toDomIdPart("a b/c:d")).toBe("a_b_c_d")
    expect(toDomIdPart("")).toBe("entry")
  })
})

describe("operationLog 模块名称与选项", () => {
  it("按点号路径 / 顶层键解析全根 i18n；缺失或非字符串返回 undefined", () => {
    const i18n = {
      statusBar: { title: "状态栏" },
      bookmarkMarkerTitle: "书签标记",
      bad: { title: 42 },
    }
    expect(resolveI18nPath(i18n, "statusBar.title")).toBe("状态栏")
    expect(resolveI18nPath(i18n, "bookmarkMarkerTitle")).toBe("书签标记")
    expect(resolveI18nPath(i18n, "bad.title")).toBeUndefined()
    expect(resolveI18nPath(i18n, "missing.key")).toBeUndefined()
    expect(resolveI18nPath(undefined, "statusBar.title")).toBeUndefined()
  })

  it("模块名优先级：moduleNames → titleI18nKey → defaultTitle → id", () => {
    const feature: FeatureMeta = {
      id: "alpha",
      defaultTitle: "甲功能",
      defaultDesc: "",
      titleI18nKey: "alpha.title",
    }
    expect(resolveModuleLabel("alpha", {
      feature,
      moduleNames: { alpha: "Alpha (i18n)" },
      i18n: { alpha: { title: "Alpha root" } },
    })).toBe("Alpha (i18n)")
    expect(resolveModuleLabel("alpha", {
      feature,
      moduleNames: { alpha: "  " },
      i18n: { alpha: { title: "Alpha root" } },
    })).toBe("Alpha root")
    expect(resolveModuleLabel("alpha", { feature, moduleNames: {}, i18n: {} })).toBe("甲功能")
    expect(resolveModuleLabel("ghost", { moduleNames: {}, i18n: {} })).toBe("ghost")
    expect(resolveModuleLabel("core", { moduleNames: { core: "插件核心" } })).toBe("插件核心")
  })

  it("选项含全部模块与计数、零记录模块仍可选、core 与未知模块追加、已选未知值保留", () => {
    const options = buildModuleOptions({
      features: FEATURES,
      moduleCounts: { alpha: 2, core: 1, ghost: 1, zeroUnknown: 0 },
      moduleNames: { alpha: "Alpha", beta: "Beta", core: "Plugin core", ghost: "Ghost" },
      allLabel: "All modules",
      selected: "missing-selected",
    })
    expect(options).toEqual([
      { value: "all", label: "All modules (4)" },
      { value: "alpha", label: "Alpha (2)" },
      { value: "beta", label: "Beta (0)" },
      { value: "core", label: "Plugin core (1)" },
      { value: "ghost", label: "Ghost (1)" },
      { value: "missing-selected", label: "missing-selected (0)" },
    ])
  })

  it("未传 moduleNames 时用 titleI18nKey / defaultTitle 兜底；已选项不重复", () => {
    const features: FeatureMeta[] = [
      { id: "alpha", defaultTitle: "甲功能", defaultDesc: "" },
      { id: "beta", defaultTitle: "乙功能", defaultDesc: "", titleI18nKey: "beta.title" },
    ]
    const options = buildModuleOptions({
      features,
      moduleCounts: { alpha: 0, beta: 3 },
      i18n: { beta: { title: "Beta root" } },
      allLabel: "全部模块",
      selected: "beta",
    })
    expect(options).toEqual([
      { value: "all", label: "全部模块 (3)" },
      { value: "alpha", label: "甲功能 (0)" },
      { value: "beta", label: "Beta root (3)" },
      { value: "core", label: "core (0)" },
    ])
  })
})
