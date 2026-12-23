/**
 * S3 文件管理器类型定义与共享常量
 *
 * 定义列表条目 S3Entry、视图偏好、操作日志 FileOpLog 等类型，
 * 以及日志上限、批量操作并发数等模块级常量（此处不放 register 逻辑）。
 */

// ========== 列表条目 ==========

/** 统一列表项：文件与文件夹共用（文件夹的 key 以 / 结尾） */
export interface S3Entry {
  /** 展示名（文件名或文件夹名，不含路径与尾部斜杠） */
  name: string
  /** 完整对象 key（文件夹为前缀，以 / 结尾） */
  key: string
  /** 是否为文件夹 */
  isFolder: boolean
  /** 文件大小（字节，文件夹为 0） */
  size: number
  /** 修改时间展示串（文件夹为空串） */
  lastModified: string
  /** 真实 epoch 毫秒时间戳（相对时间显示用） */
  timestamp?: number
}

// ========== 视图偏好 ==========

/** 列表视图模式：详细信息 / 图标网格 */
export type ViewMode = "details" | "icons"

/** 排序字段 */
export type SortField = "name" | "size" | "time"

/** 视图偏好（持久化） */
export interface FmPrefs {
  viewMode: ViewMode
  sortField: SortField
  sortAsc: boolean
}

/** 视图偏好默认值（单一事实源：TypedStorage 默认值引用此常量） */
export const DEFAULT_FM_PREFS: FmPrefs = {
  viewMode: "details",
  sortField: "name",
  sortAsc: true,
}

// ========== 操作日志 ==========

/** 文件操作类型 */
export type FileOpType = "upload" | "download" | "delete" | "copy" | "move" | "rename" | "createFolder"

/** 文件操作日志条目 */
export interface FileOpLog {
  /** 唯一 ID（时间戳） */
  id: string
  /** 操作类型 */
  type: FileOpType
  /** 操作描述文字 */
  action: string
  /** 相关文件/文件夹名 */
  fileName: string
  /** 涉及对象数（批量操作时记录） */
  itemCount?: number
  /** 文件大小（字节，单文件操作时记录） */
  fileSize?: number
  /** 操作时间（ISO 字符串） */
  time: string
  /** 是否成功 */
  success: boolean
  /** 附加消息 */
  message?: string
  /** 操作涉及的本地路径（如下载目标目录）——日志面板据此渲染"打开文件夹"按钮 */
  localPath?: string
  /** 操作来源设备名 */
  hostname?: string
  /** 失败文件清单（批量操作部分失败时展开展示） */
  detail?: FileOpLogDetail
}

/** 操作日志的失败清单详情 */
export interface FileOpLogDetail {
  /** 失败的对象 key 列表 */
  failed?: string[]
  /** 因存储上限被省略的失败条数 */
  omitted?: number
}

// ========== 常量 ==========

/** 批量对象操作（复制/删除）并发数 */
export const FILE_OP_CONCURRENCY = 4

/** 上传/下载传输并发数（带宽易饱和，用小并发） */
export const TRANSFER_CONCURRENCY = 2

/** 文件管理器的大文件分片阈值（低于共享层默认 100MB，避免整份文件常驻内存） */
export const FILE_MANAGER_MULTIPART_THRESHOLD = 16 * 1024 * 1024

/** 单个大文件的分片并发数（每片独立 Buffer，内存按此上限增长） */
export const FILE_MANAGER_PART_CONCURRENCY = 2

/** 大目录增量渲染批大小（超出后显示"加载更多"） */
export const RENDER_BATCH_SIZE = 200

/**
 * 目录缓存最多保留的目录数（近期最少使用淘汰）。
 * persistent Modal 不随面板关闭卸载，无上限缓存会在长会话遍历大量目录后持续驻留。
 */
export const MAX_CACHE_DIRS = 30

/** 面板首次打开事件名：persistent Modal 预热挂载后，首次目录列举延迟到此刻（index.ts → index.vue） */
export const S3_FM_FIRST_OPEN_EVENT = "s3FileManagerFirstOpen"

// ========== 共享工具类型 ==========

/** i18n 键清单与类型化取值（清单在 ./i18n，此处转发以保持既有 import 路径不变） */
export type { S3FileManagerI18n, S3FileManagerI18nKey } from "./i18n"

/** 确认框可选参数（危险操作取 danger 配色） */
export interface ConfirmOptions {
  confirmText?: string
  cancelText?: string
  danger?: boolean
}

/** 待确认动作的状态（null 表示无待确认项），由 useFmConfirm 维护、ConfirmDialog 渲染 */
export interface FmConfirmState extends ConfirmOptions {
  title: string
  message: string
}

/**
 * 统一确认入口签名（由 useFmConfirm 提供，注入给需要确认的 composable）。
 * 单一 Promise 出口 —— 全模块不再并存回调式 / 原生 confirm 两套实现。
 */
export type ConfirmRequest = (
  title: string,
  message: string,
  options?: ConfirmOptions,
) => Promise<boolean>
