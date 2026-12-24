// 资源管理模块类型定义：国际化文案接口 + 资源目录模型 + 删除审计模型
import type { Ref } from "vue"

/** 资源管理器国际化类型 */
export interface ResourceManagerI18n {
  panelTitle: string
  imageAssets: string
  fileAssets: string
  missingAssets: string
  unusedAssets: string
  rebuildIndex: string
  refresh: string
  loading: string
  noAssets: string
  noMissingAssets: string
  noUnusedAssets: string
  deleteUnused: string
  deleteAllUnused: string
  deleteConfirm: string
  deleteSuccess: string
  deleteFailed: string
  rebuildIndexStart: string
  rebuildIndexSuccess: string
  rebuildIndexFailed: string
  copyPath: string
  pathCopied: string
  newPath: string
  uncategorized: string
  moveAsset: string
  moveSuccess: string
  moveFailed: string
  movePathPlaceholder: string
  currentPath: string
  category: string
  cancel: string
  invalidPath: string
  refUpdateFailed: string
  loadFailed: string
  categoryImages: string
  categoryNet: string
  categoryTool: string
  categoryOther: string
  customCategoryPlaceholder: string
  apply: string
  copyFailed: string
  updatedRefs: string
  locate: string
  locateRefs: string
  locateNotFound: string
  locateFailed: string
  fileNotFound: string
  samePathHint: string
  copyMdRef: string
  mdRefCopied: string
  openInFolder: string
  openFolderFailed: string
  docAssets: string
  noDocAssets: string
  noActiveDoc: string
  currentDoc: string
  deleteCategory: string
  deleteCategoryConfirm: string
  categoryNotEmpty: string
  deleteCategorySuccess: string
  hiddenCategories: string
  restore: string
  restoreSuccess: string
  categorySettings: string
  categorySettingsHint: string
  categoryBuiltIn: string
  noCategories: string
  moveInstantlyHint: string

  // ── 图片压缩（自 imageCompressor 功能块迁入「图片资源」页签批量操作）──
  compress: string
  compressing: string
  compressDialogTitle: string
  selectAll: string
  deselectAll: string
  selectedCount: string
  selectHint: string
  compressQuality: string
  compressQualityHint: string
  compressMaxSize: string
  compressMaxSizeHint: string
  compressMaxDimension: string
  compressMaxDimensionHint: string
  compressWebWorker: string
  compressWebWorkerHint: string
  compressEstimatedTime: string
  compressUnitSecond: string
  compressUnitMinute: string
  replaceOriginals: string
  replacing: string
  replaceFailed: string
  replaceConfirmMessage: string
  replaceDoneDetail: string
  compressDoneDetail: string
  compressBatchFailed: string
  compressStats: string
  compressTotal: string
  compressSuccess: string
  compressFailed: string
  compressRatio: string
  compressTotalSaved: string
  clearCompressResult: string

  // ── 目录浏览（搜索/筛选/排序/统计/虚拟列表）──
  searchPlaceholder: string
  allKinds: string
  kindImage: string
  kindDocument: string
  kindAudio: string
  kindVideo: string
  kindArchive: string
  kindOther: string
  sortBy: string
  sortName: string
  sortSize: string
  sortRefCount: string
  sortUpdated: string
  sortAsc: string
  sortDesc: string
  filterUnreferenced: string
  filterLarge: string
  clearFilters: string
  selectedCountLabel: string
  selectAllVisible: string
  clearSelection: string
  catalogDegraded: string
  noMatchAssets: string

  // ── 重命名 ──
  rename: string
  renameTitle: string
  renamePlaceholder: string
  renameSuccess: string
  renameFailed: string
  renameInvalidChars: string
  renameEmpty: string
  renameExtChange: string
  renameExists: string
  renameAutoExt: string

  // ── 删除 / 回收站 / 审计 ──
  deleteAsset: string
  deleteTitle: string
  deleteConfirmMessage: string
  deleteReferencedWarning: string
  deleteSummary: string
  deletePartlyFailed: string
  deleteTrashHint: string
  deletionHistory: string
  deletionHistoryTitle: string
  deletionHistoryEmpty: string
  copyRestoreList: string
  restoreListCopied: string
  clearHistory: string

  // ── 引用详情 ──
  references: string
  referencesTitle: string
  noReferences: string
  refCountLabel: string
  referenceTypeBlock: string
  referenceTypeAttribute: string
  referenceTypeOther: string
  deepScan: string
  deepScanHint: string

  // ── 上传 / 导出 ──
  upload: string
  uploading: string
  uploadSuccess: string
  uploadFailed: string
  uploadDropHint: string
  exportSelected: string
  exporting: string
  exportSuccess: string
  exportFailed: string
  exportTooLarge: string

  // ── 预览 ──
  previewUnsupported: string
  previewOpenFolder: string

  // ── 操作日志（事实标签；动作标题复用已有动词文案）──
  logFactTotal: string
  logFactSuccess: string
  logFactFailed: string
  logFactUpdatedRefs: string
  logCompressFailed: string
}

/** 资源大类：按扩展名归类的 6 个统计分组 */
export type AssetKind = "image" | "document" | "audio" | "video" | "archive" | "other"

/** 排序字段 */
export type AssetSortBy = "name" | "size" | "refCount" | "mtime"

/** 排序方向 */
export type SortDirection = "asc" | "desc"

/** 磁盘扫描得到的原始文件条目（尚无引用信息） */
export interface AssetFileEntry {
  /** 列表/引用形态路径（assets/...，磁盘原样文件名） */
  path: string
  /** 磁盘形态路径（与 path 一致，保留字段以明确语义） */
  diskPath: string
  name: string
  /** 小写扩展名，不含点 */
  ext: string
  kind: AssetKind
  /** 字节数；内核 readDir 回退路径下为 0 */
  size: number
  /** 修改时间戳（毫秒）；回退路径下为 0 */
  mtime: number
}

/** 合并引用信息后的资源条目 */
export interface AssetItem extends AssetFileEntry {
  /** 引用处数（assets 表按 path 去重计数） */
  refCount: number
  /** 引用文档数 */
  docCount: number
  /**
   * 是否未被引用。
   * 目录列表用 `assets` 索引的引用计数为 0 作近似标记（毫秒级）；
   * 权威清单（含属性视图/PDF 标注）在「未使用资源」页签单独获取。
   */
  unreferenced: boolean
}

/** 资源目录快照 */
export interface AssetCatalogSnapshot {
  items: AssetItem[]
  /** 引用/未使用阶段是否降级（查询失败时为 true，列表仍可用） */
  degraded: boolean
  /** 文件枚举来源：桌面 fs 快路径 / 内核 readDir 回退 */
  source: "local-fs" | "kernel"
  /** files = 仅文件清单（引用信息未到）；complete = 已合并引用与未使用数据 */
  phase: "files" | "complete"
  loadedAt: number
}

/** assets 表聚合出的引用计数 */
export interface AssetRefInfo {
  refCount: number
  docCount: number
}

/** 单类资源的数量/体积统计 */
export interface AssetStatsEntry {
  count: number
  bytes: number
}

/** 单条引用视图（引用详情弹窗） */
export interface AssetReferenceView {
  blockId: string
  rootId: string
  /** 文档路径（相对工作区） */
  docPath: string
  /** 人类可读文档路径 */
  hPath: string
  /** 命中片段（已截断） */
  snippet: string
  /** 引用类型：block / attribute / other */
  type: "block" | "attribute" | "other"
}

/** 删除审计中的单条记录 */
export interface DeletionBatchItem {
  path: string
  size: number
  refCount: number
}

/** 一次删除操作批次（FIFO 上限由 deletionLog 维护） */
export interface DeletionBatch {
  id: string
  at: number
  actionType: "single-delete" | "batch-delete" | "unused-cleanup"
  destination: "os-trash"
  items: DeletionBatchItem[]
  freedBytes: number
}

/** 统一的资源多选状态（压缩/删除/导出共用，避免各功能各存一份） */
export interface AssetSelection {
  selected: Ref<Set<string>>
  toggle: (path: string) => void
  addMany: (paths: string[]) => void
  removeMany: (paths: string[]) => void
  clear: () => void
}

/** 分类栏条目：key 为归一化小写分类目录名，label 为展示文案 */
export interface CategoryItem {
  key: string
  label: string
  /** 是否为内置预设分类（内置可删除=隐藏，删除后可从「已隐藏」恢复） */
  builtIn: boolean
}

/** 压缩目标：仅需路径（压缩时按需读取文件内容，避免常驻持有 Blob） */
export interface CompressTarget {
  path: string
}

/** 压缩参数（自 imageCompressor 迁入） */
export interface CompressOptions {
  maxSizeMB?: number
  maxWidthOrHeight?: number
  quality?: number
  useWebWorker?: boolean
  fileType?: string
}

/** 单张图片的压缩结果 */
export interface CompressResult {
  success: boolean
  /** 资源路径（列表形态，非磁盘形态） */
  originalPath: string
  /** 原始字节数（读取失败时为 0） */
  originalSize: number
  compressedBlob?: Blob
  compressedSize?: number
  error?: string
}
