/**
 * 文档分析功能 - StatsOverview 卡片元数据表
 *
 * 从 types/index.ts 拆出：index.ts 保持为纯类型定义，本文件收纳由类型驱动的展示元数据。
 * 文案一律以 i18n 键（labelKey / titleKey）声明，由视图层按当前语言解析。
 */
import type { StatCardDef, StatSectionDef } from "./index"
import { untaggedDocsCount } from "./constants"

/** 统计分区定义（概览 Tab 的卡片分组） */
export const STAT_SECTIONS: StatSectionDef[] = [
  {
    key: "size", titleKey: "sectionSize", icon: "mdi:harddisk",
    cards: [
      { id: "0B", labelKey: "cardSizeZero", statKey: "zeroByteDocs", colorClass: "zero" },
      { id: "small", labelKey: "cardSizeSmall", statKey: "smallDocs", colorClass: "small" },
      { id: "medium", labelKey: "cardSizeMedium", statKey: "mediumDocs", colorClass: "medium" },
      { id: "large", labelKey: "cardSizeLarge", statKey: "largeDocs", colorClass: "large" },
      { id: "xlarge", labelKey: "cardSizeXlarge", statKey: "xlargeDocs", colorClass: "xlarge" },
    ],
  },
  {
    key: "time", titleKey: "sectionTime", icon: "mdi:clock-outline",
    cards: [
      { id: "7days", labelKey: "cardTime7", statKey: "updatedIn7Days", colorClass: "time-green" },
      { id: "30days", labelKey: "cardTime30", statKey: "updatedIn30Days", colorClass: "time-yellow" },
      { id: "1to2month", labelKey: "cardTime1To2", statKey: "updatedIn1To2Months", colorClass: "time-cyan" },
      { id: "2to3month", labelKey: "cardTime2To3", statKey: "updatedIn2To3Months", colorClass: "time-orange" },
      { id: "halfYear", labelKey: "cardTimeHalf", statKey: "updatedOverHalfYear", colorClass: "time-red" },
    ],
  },
  {
    key: "bookmark", titleKey: "sectionBookmark", icon: "mdi:bookmark-outline",
    extraRows: "bookmarkDistribution",
    cards: [
      { id: "hasBookmark", labelKey: "cardBookmarkYes", statKey: "bookmarkedDocs", colorClass: "bookmark-color" },
      { id: "noBookmark", labelKey: "cardBookmarkNo", statKey: "noBookmarkDocs", colorClass: "no-bookmark-color" },
    ],
  },
  {
    key: "publish", titleKey: "sectionPublish", icon: "mdi:cloud-check-outline",
    cards: [
      { id: "fullPublish", labelKey: "cardPublishFull", statKey: "fullPublishDocs", colorClass: "full-publish-color" },
      { id: "partialPublish", labelKey: "cardPublishPartial", statKey: "partialPublishDocs", colorClass: "partial-publish-color" },
      { id: "noPublish", labelKey: "cardPublishNone", statKey: "noPublishDocs", colorClass: "no-publish-color" },
    ],
  },
]

/** 质量 Tab 卡片元数据（与概览分区卡片同构，驱动 v-for 渲染） */
export const QUALITY_CARDS: StatCardDef[] = [
  { id: "deep", labelKey: "cardDeep", statKey: "deepDocs", colorClass: "depth-color" },
  { id: "hasImage", labelKey: "cardImage", statKey: "imageDocs", colorClass: "img-color", suffixStatKey: "totalImages" },
  { id: "hasTag", labelKey: "cardTagged", statKey: "taggedDocs", colorClass: "time-green" },
  // 无标签走 totalDocs - taggedDocs（与健康度扣分项同一口径）
  { id: "noTag", labelKey: "cardUntagged", colorClass: "time-red", resolveValue: (s) => untaggedDocsCount(s) },
  { id: "hasAlias", labelKey: "cardAlias", statKey: "aliasedDocs", colorClass: "time-cyan" },
  { id: "hasMemo", labelKey: "cardMemo", statKey: "memoedDocs", colorClass: "time-purple" },
  { id: "hasRef", labelKey: "cardRef", statKey: "refDocs", colorClass: "ref-color", suffixStatKey: "totalRefs" },
  { id: "incomingRef", labelKey: "cardIncomingRef", statKey: "incomingRefDocs", colorClass: "time-cyan" },
  { id: "orphanDoc", labelKey: "cardOrphan", statKey: "orphanDocs", colorClass: "zero" },
  { id: "duplicate", labelKey: "cardDuplicate", colorClass: "dup",
    resolveValue: (_s, ctx) => ctx.effectiveDupDocs,
    suffixValue: (_s, ctx) => ctx.effectiveDupGroupCount,
    suffixUnitKey: "dupGroups" },
]
