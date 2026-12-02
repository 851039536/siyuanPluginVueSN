/**
 * 快捷键工具（工具合集 `tools/shortcut`）
 * 功能：在工具合集面板中以紧凑卡片展示与管理快捷键（预置 + 自定义）
 * 注册：`../registry.ts`；数据初始化：`./bootstrap.ts`（幂等，无需在这里注册任何东西）
 */
import {
  getShortcutManager,
  ShortcutManager,
} from "./manager"

/**
 * 导出管理器与数据类型
 */
export { ensureShortcutData } from "./bootstrap"
export {
  getShortcutManager,
  ShortcutManager,
}

export type {
  ShortcutCategory,
  ShortcutDisplay,
  ShortcutDisplayKind,
  ShortcutExportPayload,
  ShortcutFormData,
  ShortcutGroup,
  ShortcutImportResult,
  ShortcutInfo,
  ShortcutMergeResult,
  ShortcutQuery,
} from "./types"

export {
  CATEGORY_LABEL_I18N_KEYS,
  EXPORT_PAYLOAD_TYPE,
  EXPORT_PAYLOAD_VERSION,
  TOOL_CATEGORIES,
} from "./types"

export {
  filterShortcuts,
  groupShortcuts,
  isKeyCombo,
  listGroups,
  resolveShortcutDisplay,
  sanitizeShortcutArray,
  searchShortcuts,
  splitKeySequences,
} from "./utils"

export {
  buildExportFileName,
  buildExportPayload,
  mergeImport,
  parseImportPayload,
  serializeExport,
} from "./dataTransfer"
