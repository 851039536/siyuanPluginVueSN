/**
 * S3 文件管理器快捷键判定（纯函数，无 DOM / Vue 依赖）
 *
 * 只识别文件级 Ctrl/Cmd+C 与 Ctrl/Cmd+V。调用方负责从事件与界面状态收集输入，
 * 因而输入框、弹窗、忙碌态与面板不可见等边界都能单独单测。
 */

export type S3FmShortcutAction = "copy" | "paste"

export interface S3FmShortcutInput {
  /** KeyboardEvent.key（只比较 C/c、V/v） */
  key: string
  ctrlKey: boolean
  metaKey: boolean
  altKey: boolean
  shiftKey: boolean
  repeat: boolean
  isComposing: boolean
  /** 焦点位于可编辑控件内（input / textarea / select / contenteditable / textbox） */
  editableTarget: boolean
  /** 面板不可见、未配置，或命名/配置/目标/日志/确认弹窗、右键菜单打开 */
  uiBlocked: boolean
  /** 文件操作、传输、目录加载或原位刷新进行中 */
  busy: boolean
  hasSelection: boolean
  hasClipboard: boolean
}

export function resolveS3FmShortcut(input: S3FmShortcutInput): S3FmShortcutAction | null {
  if (
    input.editableTarget
    || input.uiBlocked
    || input.busy
    || input.repeat
    || input.isComposing
  ) {
    return null
  }
  if (!(input.ctrlKey || input.metaKey) || input.altKey || input.shiftKey) {
    return null
  }
  const key = input.key.toLowerCase()
  if (key === "c") { return input.hasSelection ? "copy" : null }
  if (key === "v") { return input.hasClipboard ? "paste" : null }
  return null
}
