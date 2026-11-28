/**
 * 文档分析功能 - 常量与元数据表
 *
 * 从 types/index.ts 拆出：index.ts 保持为纯类型定义，本文件收纳默认值、
 * 元数据表与由类型派生的运行时常量。
 */
import type {
  DeductionOptionDef,
  DepthStats,
  DocStats,
  FilterOptions,
  HealthSettings,
  PlatformMeta,
  PublishPromoteConfig,
  SortField,
  ViewSettings,
} from "./index"
import type { DocI18nKey } from "./i18n"
import { PUBLISH_PLATFORMS } from "@/config/publishPlatforms"

/** 排序字段下拉选项（value 与 SortField 联合类型编译期绑定；labelKey 由视图层按 i18n 解析） */
export const SORT_FIELD_OPTIONS: { value: SortField, labelKey: DocI18nKey }[] = [
  { value: "wordCount", labelKey: "sortByWordCount" },
  { value: "title", labelKey: "sortByTitleField" },
  { value: "notebook", labelKey: "sortByNotebookField" },
  { value: "updated", labelKey: "sortByUpdated" },
  { value: "depth", labelKey: "sortByDepth" },
  { value: "refCount", labelKey: "sortByRefCount" },
  { value: "imageCount", labelKey: "sortByImageCount" },
  { value: "bookmark", labelKey: "sortByBookmark" },
]

/** 默认过滤选项 */
export const DEFAULT_FILTER_OPTIONS: FilterOptions = {
  titleKeyword: "",
  contentKeyword: "",
  notebookId: "",
  sortField: "wordCount",
  sortOrder: "asc",
  wordCountMin: 0,
  wordCountMax: 30000,
  bookmarkName: "",
}

/** 默认视图偏好设置 */
export const DEFAULT_VIEW_SETTINGS: ViewSettings = {
  hideZero: false,
}

/**
 * 默认平台元数据（用户未自定义时使用）
 * 由跨功能共享真源 @/config/publishPlatforms 派生，避免与 docNavigation 各写一份。
 */
export const DEFAULT_PLATFORM_META: PlatformMeta[] = PUBLISH_PLATFORMS.map((p) => ({
  id: p.id,
  matchers: [...p.matchers],
  name: p.name,
  url: p.url,
  fullCheck: true,
}))

/** 默认文档统计零值 */
export const DEFAULT_DOC_STATS: DocStats = {
  totalDocs: 0,
  zeroByteDocs: 0,
  smallDocs: 0,
  mediumDocs: 0,
  largeDocs: 0,
  xlargeDocs: 0,
  updatedIn7Days: 0,
  updatedIn30Days: 0,
  updatedIn1To2Months: 0,
  updatedIn2To3Months: 0,
  updatedOverHalfYear: 0,
  deepDocs: 0,
  refDocs: 0,
  totalRefs: 0,
  imageDocs: 0,
  totalImages: 0,
  bookmarkedDocs: 0,
  noBookmarkDocs: 0,
  fullPublishDocs: 0,
  partialPublishDocs: 0,
  noPublishDocs: 0,
  taggedDocs: 0,
  aliasedDocs: 0,
  memoedDocs: 0,
  incomingRefDocs: 0,
  orphanDocs: 0,
  platformCounts: {},
  wordCountDistribution: [],
  bookmarkDistribution: [],
}

/** 生成全新的默认统计对象（嵌套字段深拷贝，避免与 DEFAULT_DOC_STATS 常量共享引用被意外污染） */
export function makeDefaultDocStats(): DocStats {
  return { ...DEFAULT_DOC_STATS, platformCounts: {}, wordCountDistribution: [], bookmarkDistribution: [] }
}

/** 默认发布推广文案配置 */
export const DEFAULT_PUBLISH_PROMOTE: PublishPromoteConfig = {
  enabled: true,
  text: "公众号搜「oykperson」，一起学习，共同成长！",
}

/** 统计类别 i18n 键映射（键名固定，文案由视图层解析） */
const CATEGORY_LABEL_KEYS: Record<string, DocI18nKey> = {
  "0B": "cat0B",
  "small": "catSmall",
  "medium": "catMedium",
  "large": "catLarge",
  "xlarge": "catXlarge",
  "duplicate": "catDuplicate",
  "7days": "cat7days",
  "30days": "cat30days",
  "1to2month": "cat1to2month",
  "2to3month": "cat2to3month",
  "halfYear": "catHalfYear",
  "deep": "catDeep",
  "hasRef": "catHasRef",
  "hasImage": "catHasImage",
  "hasBookmark": "catHasBookmark",
  "noBookmark": "catNoBookmark",
  "fullPublish": "catFullPublish",
  "partialPublish": "catPartialPublish",
  "noPublish": "catNoPublish",
  "hasTag": "catHasTag",
  "noTag": "catNoTag",
  "hasAlias": "catHasAlias",
  "hasMemo": "catHasMemo",
  "incomingRef": "catIncomingRef",
  "orphanDoc": "catOrphanDoc",
}

/** 获取统计类别的 i18n 键（未知类别返回 undefined，由调用方决定不显示） */
export function getCategoryLabelKey(category: string): DocI18nKey | undefined {
  return CATEGORY_LABEL_KEYS[category]
}

/** 字数分布最高档标识（健康度扣分项引用此常量，避免字符串耦合） */
export const WC_TOP_BIN_ID = "20000plus"

/** 字数分档 id → i18n 键（id 为稳定数据标识，文案随语言变化） */
export const WORD_COUNT_BIN_LABEL_KEYS: Record<string, DocI18nKey> = {
  "0to500": "wcBin0to500",
  "500to2000": "wcBin500to2000",
  "2000to5000": "wcBin2000to5000",
  "5000to10000": "wcBin5000to10000",
  "10000to20000": "wcBin10000to20000",
  [WC_TOP_BIN_ID]: "wcBin20000plus",
}

/** 无标签文档数（totalDocs - taggedDocs，质量卡片与健康度扣分项共用同一口径） */
export function untaggedDocsCount(stats: DocStats): number {
  return Math.max(0, stats.totalDocs - stats.taggedDocs)
}

/** 默认健康度设置：全部扣分项启用（新增项默认开启，用户可在健康度面板取消） */
export const DEFAULT_HEALTH_SETTINGS: HealthSettings = {
  enabledDeductions: [
    "zeroByte", "duplicate", "noBookmark", "partialPublish",
    "deepGt7", "wcGt20000", "orphan", "noTag", "noPublish",
  ],
  zeroByteExcludeBookmarks: [],
}

/** 可选扣分项注册表（按当前功能已有统计指标生成） */
export const DEDUCTION_OPTIONS: DeductionOptionDef[] = [
  { key: "zeroByte", labelKey: "dedZeroByte", resolve: (stats) => stats.zeroByteDocs },
  {
    key: "duplicate",
    labelKey: "dedDuplicate",
    resolve: (_stats, ctx) => Math.max(0, ctx.effectiveDupDocs - ctx.effectiveDupGroupCount),
  },
  {
    key: "noBookmark",
    labelKey: "dedNoBookmark",
    resolve: (stats) => Math.max(0, stats.noBookmarkDocs - stats.zeroByteDocs),
  },
  { key: "partialPublish", labelKey: "dedPartialPublish", resolve: (stats) => stats.partialPublishDocs },
  {
    key: "deepGt7",
    labelKey: "dedDeepGt7",
    resolve: (_stats, _ctx, depthStats: DepthStats) =>
      depthStats.depthDistribution
        .filter((d) => d.depth > 7)
        .reduce((sum, d) => sum + d.count, 0),
  },
  {
    key: "wcGt20000",
    labelKey: "dedWcGt20000",
    resolve: (stats) =>
      stats.wordCountDistribution
        .filter((d) => d.id === WC_TOP_BIN_ID)
        .reduce((sum, d) => sum + d.count, 0),
  },
  { key: "orphan", labelKey: "dedOrphan", resolve: (stats) => stats.orphanDocs },
  {
    key: "noTag",
    labelKey: "dedNoTag",
    resolve: (stats) => untaggedDocsCount(stats),
  },
  { key: "noPublish", labelKey: "dedNoPublish", resolve: (stats) => stats.noPublishDocs },
]
