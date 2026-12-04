/**
 * 当前思源编辑器解析。
 *
 * 官方插件 API（getActiveEditor / getAllEditor）优先，覆盖页签、浮窗与多分屏；
 * 旧版本或 API 异常时再回退 DOM 查询。所有调用都做了守卫，避免宿主缺少新 API 时抛错。
 */
import { getActiveEditor, getAllEditor } from "siyuan"
import type { IProtyle } from "siyuan"

/** 编辑器最小结构（只声明本文件用到的字段，便于单测构造假对象） */
export interface EditorLike {
  protyle?: IProtyle
}

export interface ActiveEditorInfo {
  /** 文档 id（rootID 优先） */
  id: string
  /** 编辑器标题栏文本；API 读取失败时为空串，由调用方回退 getBlockByID */
  title: string
  protyle?: IProtyle
}

function asEditor(value: unknown): EditorLike | null {
  if (!value || typeof value !== "object") return null
  const candidate = value as EditorLike
  return candidate.protyle ? candidate : null
}

/** 从编辑器实例取所属文档 id：rootID 优先，回退 block.id */
export function getEditorDocId(editor: unknown): string | null {
  const protyle = asEditor(editor)?.protyle
  const id = protyle?.block?.rootID || protyle?.block?.id
  return typeof id === "string" && id ? id : null
}

/** 从编辑器标题栏取标题（仅作 API 失败时的兜底） */
export function getEditorTitle(editor: unknown): string {
  return asEditor(editor)?.protyle?.title?.editElement?.textContent?.trim() ?? ""
}

/**
 * 纯选择逻辑：优先活动窗口内的编辑器，否则取第一个。
 * 独立导出以便在 node 环境用假对象单测，不依赖真实 DOM。
 */
export function pickActiveEditor(editors: EditorLike[]): EditorLike | null {
  if (!editors.length) return null
  return editors.find(
    (editor) => editor.protyle?.element?.closest?.(".layout__wnd--active"),
  ) ?? editors[0] ?? null
}

function toActiveEditorInfo(value: unknown): ActiveEditorInfo | null {
  const editor = asEditor(value)
  const id = getEditorDocId(editor)
  if (!editor?.protyle || !id) return null
  return {
    id,
    title: getEditorTitle(editor),
    protyle: editor.protyle,
  }
}

/** 官方 getActiveEditor：wndActive=true 取当前激活窗口，false 再兜底一次 */
function getByOfficialApi(): ActiveEditorInfo | null {
  const activeFn = getActiveEditor as ((wndActive?: boolean) => unknown) | undefined
  if (typeof activeFn !== "function") return null

  for (const wndActive of [true, false]) {
    try {
      const info = toActiveEditorInfo(activeFn(wndActive))
      if (info) return info
    } catch {
      // 旧版本/编辑器未就绪时可能抛错，继续走下一个兜底
    }
  }
  return null
}

/** 官方 getAllEditor：优先活动窗口内的编辑器，过滤掉没有文档 id 的搜索/自定义编辑器 */
function getByAllEditors(): ActiveEditorInfo | null {
  try {
    const editors: EditorLike[] = []
    for (const value of getAllEditor() as unknown[]) {
      const editor = asEditor(value)
      if (editor && getEditorDocId(editor)) editors.push(editor)
    }
    return toActiveEditorInfo(pickActiveEditor(editors))
  } catch {
    return null
  }
}

/** DOM 最后兜底：只取文档 id，标题交给 API */
function getByDom(): ActiveEditorInfo | null {
  if (typeof document === "undefined") return null

  const root = document.querySelector(
    ".layout__wnd--active .protyle:not(.fn__none)",
  ) ?? document.querySelector(".protyle:not(.fn__none)")
  const id = root
    ?.querySelector(".protyle-background[data-node-id], .protyle-title[data-node-id]")
    ?.getAttribute("data-node-id")
    ?? root?.getAttribute("data-node-id")

  return id ? { id, title: "" } : null
}

/** 当前活动文档；没有打开文档或无法识别时返回 null */
export function getActiveEditorInfo(): ActiveEditorInfo | null {
  return getByOfficialApi() ?? getByAllEditors() ?? getByDom()
}
