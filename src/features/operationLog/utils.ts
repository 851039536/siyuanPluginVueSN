/**
 * 操作日志 Dock 页面 - 纯工具函数
 *
 * 不依赖 Vue、DOM 或思源运行时，可被 Node 单测直接加载。
 * 查询/计数本身复用 `@/utils/operationLog/query`，这里只负责时间边界、展示
 * 格式、模板替换与模块选项派生。
 */
import type { SelectOption } from "@/components/Select.vue"
import type { ModuleFeatureMeta, TimeRangeKey } from "./types"

/** 时间范围边界：`from` 含边界、`to` 不含边界（与 OperationLogQuery 一致）。 */
export interface TimeBounds {
  from?: number
  to?: number
}

/** 自然日跨度（含今天）；`all` 不返回边界。 */
const RANGE_DAYS: Record<Exclude<TimeRangeKey, "all">, number> = {
  today: 1,
  "7d": 7,
  "30d": 30,
}

/**
 * 按本地自然日计算时间范围。
 *
 * - `today`：今天 00:00:00.000（本地）起，至明天 00:00:00.000（不含）。
 * - `7d`：含今天在内的 7 个自然日（今天往前推 6 天 00:00 起）。
 * - `30d`：含今天在内的 30 个自然日（今天往前推 29 天 00:00 起）。
 * - `all`：不限制。
 *
 * 使用 `Date#setDate` 做“日历日”加减，跨夏令时切换时仍是本地零点。
 */
export function resolveTimeRange(range: TimeRangeKey, now: number): TimeBounds {
  if (range === "all" || !Number.isFinite(now) || !(range in RANGE_DAYS)) return {}
  const days = RANGE_DAYS[range]
  const todayStart = new Date(now)
  todayStart.setHours(0, 0, 0, 0)
  const tomorrowStart = new Date(todayStart.getTime())
  tomorrowStart.setDate(tomorrowStart.getDate() + 1)
  const from = new Date(todayStart.getTime())
  from.setDate(from.getDate() - (days - 1))
  return { from: from.getTime(), to: tomorrowStart.getTime() }
}

function pad2(value: number): string {
  return String(value).padStart(2, "0")
}

/** 本地时间 `YYYY-MM-DD HH:mm:ss`（24 小时制）；非法输入回退占位符。 */
export function formatLocalDateTime(at: number): string {
  if (!Number.isFinite(at)) return "—"
  const date = new Date(at)
  if (Number.isNaN(date.getTime())) return "—"
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} `
    + `${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`
}

/** 耗时展示：不足 1 秒用毫秒，其余用秒（两位小数）；缺省/非法值显示占位符。 */
export function formatDuration(ms: number | undefined): string {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms < 0) return "—"
  const rounded = Math.round(ms)
  if (rounded < 1000) return `${rounded} ms`
  return `${(rounded / 1000).toFixed(2)} s`
}

/**
 * 用 `{name}` 占位符替换文案参数；未提供的占位符原样保留，
 * 便于在开发期一眼看出漏传的 i18n 参数。
 */
export function fillTemplate(template: string, params: Record<string, string | number>): string {
  if (typeof template !== "string" || !template) return ""
  return template.replace(/\{(\w+)\}/g, (match, key: string) => (
    Object.prototype.hasOwnProperty.call(params, key) ? String(params[key]) : match
  ))
}

/** 把任意记录 id 收敛为可安全用于 `id` 属性的片段（保留字母、数字、下划线与连字符）。 */
export function toDomIdPart(raw: string): string {
  return String(raw ?? "").replace(/[^A-Za-z0-9_-]/g, "_") || "entry"
}

/** 按点号路径读取 i18n 文本；值为非空字符串才算命中。 */
export function resolveI18nPath(i18n: Record<string, unknown> | undefined, key: string): string | undefined {
  if (!i18n || !key) return undefined
  const value = key.includes(".")
    ? key.split(".").reduce<unknown>((acc, part) => (
        acc && typeof acc === "object" ? (acc as Record<string, unknown>)[part] : undefined
      ), i18n)
    : i18n[key]
  return typeof value === "string" && value.trim() ? value : undefined
}

export interface ModuleLabelContext {
  /** 对应 FEATURE_CONFIG 条目（未知模块可缺省）。 */
  feature?: ModuleFeatureMeta
  /** operationLog.moduleNames：模块 id → 当前语言名称，优先使用。 */
  moduleNames?: Record<string, string>
  /** 插件全根 i18n，用于解析 FEATURE_CONFIG.titleI18nKey 兜底。 */
  i18n?: Record<string, unknown>
}

/**
 * 解析模块显示名：i18n `moduleNames` 优先 → FEATURE_CONFIG 的 `titleI18nKey`
 * → `defaultTitle` → 原始 id。页面加载时零模块中文硬编码。
 */
export function resolveModuleLabel(id: string, context: ModuleLabelContext = {}): string {
  const mapped = context.moduleNames?.[id]
  if (typeof mapped === "string" && mapped.trim()) return mapped.trim()
  const feature = context.feature
  if (feature?.titleI18nKey) {
    const translated = resolveI18nPath(context.i18n, feature.titleI18nKey)
    if (translated) return translated
  }
  if (feature?.defaultTitle) return feature.defaultTitle
  return id
}

export interface ModuleOptionsInput {
  /** FEATURE_CONFIG（按配置顺序展示；无记录的模块也会出现）。 */
  features: readonly ModuleFeatureMeta[]
  /** 查询返回的各模块命中数（已应用除 module 外的全部筛选）。 */
  moduleCounts: Readonly<Partial<Record<string, number>>>
  /** i18n moduleNames。 */
  moduleNames?: Record<string, string>
  /** 插件全根 i18n（titleI18nKey 兜底）。 */
  i18n?: Record<string, unknown>
  /** 当前模块筛选项；若已不在候选中（如未知模块归零）仍保留选项，避免值悬空。 */
  selected?: string
  /** “全部模块”文案。 */
  allLabel: string
}

/**
 * 构建模块下拉选项：`全部模块 (N)`、FEATURE_CONFIG 中每个模块 `名称 (n)`、
 * `core`（插件核心）以及日志里出现但配置中不存在的未知模块。计数为 0 的
 * 模块同样可选。
 */
export function buildModuleOptions(input: ModuleOptionsInput): SelectOption[] {
  const {
    features,
    moduleCounts,
    moduleNames,
    i18n,
    selected,
    allLabel,
  } = input
  const countOf = (id: string): number => {
    const value = moduleCounts[id]
    return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0
  }
  let allCount = 0
  for (const value of Object.values(moduleCounts)) {
    if (typeof value === "number" && Number.isFinite(value) && value > 0) allCount += value
  }

  const options: SelectOption[] = [
    { value: "all", label: `${allLabel} (${allCount})` },
  ]
  const known = new Set<string>(["all", "core"])
  for (const feature of features) {
    known.add(feature.id)
    options.push({
      value: feature.id,
      label: `${resolveModuleLabel(feature.id, { feature, moduleNames, i18n })} (${countOf(feature.id)})`,
    })
  }
  // core 不属于 FEATURE_CONFIG，但插件级基础设施动作会落到这里。
  options.push({
    value: "core",
    label: `${resolveModuleLabel("core", { moduleNames, i18n })} (${countOf("core")})`,
  })
  for (const [id, value] of Object.entries(moduleCounts)) {
    if (known.has(id)) continue
    if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) continue
    options.push({
      value: id,
      label: `${resolveModuleLabel(id, { moduleNames, i18n })} (${value})`,
    })
  }
  if (selected && !known.has(selected) && !options.some(option => option.value === selected)) {
    options.push({
      value: selected,
      label: `${resolveModuleLabel(selected, { moduleNames, i18n })} (0)`,
    })
  }
  return options
}
