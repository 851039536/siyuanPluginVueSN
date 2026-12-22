/**
 * S3 文件管理器持久化存储槽
 *
 * 全部走 PluginStorage + TypedStorage（思源 saveData JSON 槽）：
 * 只保存共享档案引用、自己的浏览根与超时，以及日志/视图偏好。
 * 凭证、端点、桶由共享连接注册表统一保存，本模块不再保留第二份。
 *
 * 不使用 SQLite：`plugin.db` 位于思源同步目录，Windows 下连接持有会让同步引擎的
 * rename 失败。日志是辅助信息，整份重写可接受（上限 200 条）。
 */
import type { Plugin } from "siyuan"
import { S3_FILE_MANAGER_SETTINGS_KEY } from "@/utils/s3/types"
import { PluginStorage } from "@/utils/pluginStorage"
import { TypedStorage } from "@/utils/typedStorage"
import type { S3ConnectionScope } from "@/utils/s3/connections"
import { EMPTY_S3_SCOPE } from "@/utils/s3/connections"
import { getS3ConnectionStore } from "@/utils/s3/connectionStore"
import type { S3ConnectionStore } from "@/utils/s3/connectionStore"
import type { FileOpLog, FmPrefs } from "./index"
import { DEFAULT_FM_PREFS } from "./index"

// ========== 存储键常量 ==========

const STORAGE_KEYS = {
  LOG: "s3-file-manager-log",
  PREFS: "s3-file-manager-prefs",
} as const

// ========== 存储类 ==========

export class S3FileManagerStorage {
  /** 共享连接注册表（与备份、密码箱同一份） */
  readonly connections: S3ConnectionStore
  /** 浏览根、超时与共享连接档案引用；不保存凭证 */
  readonly settings: TypedStorage<S3ConnectionScope>
  /** 操作日志（上限 MAX_LOG_COUNT 条，由 composable 截断） */
  readonly logs: TypedStorage<{ logs: FileOpLog[] }>
  /** 视图偏好（视图模式/排序） */
  readonly prefs: TypedStorage<FmPrefs>
  constructor(plugin: Plugin) {
    const storage = new PluginStorage(plugin)
    this.connections = getS3ConnectionStore(plugin)
    this.settings = new TypedStorage(storage, S3_FILE_MANAGER_SETTINGS_KEY, { ...EMPTY_S3_SCOPE })
    this.logs = new TypedStorage(storage, STORAGE_KEYS.LOG, { logs: [] })
    this.prefs = new TypedStorage(storage, STORAGE_KEYS.PREFS, { ...DEFAULT_FM_PREFS })
  }
}
