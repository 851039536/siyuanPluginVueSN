/**
 * 通用 DOM 操作工具函数
 *
 * 消除各功能模块中重复的剪贴板、下载、样式注入等 DOM 操作模式。
 */
import { getElectronModules } from "./nodeModules"

/**
 * 降级复制到剪贴板（当 navigator.clipboard 不可用时）
 * @returns 是否复制成功
 */
export function fallbackCopyToClipboard(text: string): boolean {
  const textarea = document.createElement("textarea")
  textarea.value = text
  textarea.style.cssText = "position:fixed;left:-9999px;opacity:0;"
  document.body.appendChild(textarea)
  textarea.select()
  try {
    // execCommand 在部分浏览器不抛异常而是返回 false 表示失败，须回传其结果
    return document.execCommand("copy")
  } catch {
    return false
  } finally {
    textarea.remove()
  }
}

/**
 * 复制文本到剪贴板（优先使用 Clipboard API，失败时降级）
 * @param text 待复制文本
 * @param options.clearAfterMs 可选：复制成功后延迟多少毫秒尽力清空剪贴板（口令类内容用）
 *   ⚠️ 尽力而为：若期间用户又复制了别的内容，这里仍会清空（浏览器不允许无权限读取剪贴板，
 *   无法判断当前内容是否仍是本次写入的值）。仅用于「降低残留窗口」，不作为安全边界。
 * @returns 是否复制成功
 */
export async function copyToClipboard(
  text: string,
  options: { clearAfterMs?: number } = {},
): Promise<boolean> {
  let ok = false
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      ok = true
    } else {
      ok = fallbackCopyToClipboard(text)
    }
  } catch {
    ok = fallbackCopyToClipboard(text)
  }

  const clearAfterMs = options.clearAfterMs ?? 0
  if (ok && clearAfterMs > 0) {
    setTimeout(() => {
      void (async () => {
        try {
          if (navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText("")
          } else {
            fallbackCopyToClipboard("")
          }
        } catch {
          // 清空失败（窗口失焦/权限变化）不打扰用户
        }
      })()
    }, clearAfterMs)
  }

  return ok
}

/**
 * 触发浏览器文件下载
 * @param url 文件 URL（data: URL 或远程 URL；object URL 请用 triggerBlobDownload）
 * @param filename 下载文件名
 */
export function triggerDownload(url: string, filename: string): void {
  const a = document.createElement("a")
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  // 仅移除锚点；URL 生命周期由调用方负责（object URL 的 revoke 交给 triggerBlobDownload）
  setTimeout(() => {
    a.remove()
  }, 100)
}

/**
 * 触发 Blob 文件下载
 * @param blob 文件 Blob 数据
 * @param filename 下载文件名
 */
export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  triggerDownload(url, filename)
  // 由创建者负责回收 object URL，避免越权 revoke 调用方传入的其他 URL
  setTimeout(() => {
    URL.revokeObjectURL(url)
  }, 100)
}

/**
 * 注入或更新 <style> 标签到 <head>
 * @param id style 元素 ID（用于幂等更新）
 * @param css CSS 文本内容
 */
export function injectStyle(id: string, css: string): void {
  const existing = document.getElementById(id)
  if (existing) {
    existing.textContent = css
    return
  }

  const style = document.createElement("style")
  style.id = id
  style.textContent = css
  document.head.appendChild(style)
}

/**
 * 移除已注入的 <style> 标签
 * @param id style 元素 ID
 */
export function removeStyle(id: string): void {
  const existing = document.getElementById(id)
  if (existing) {
    existing.remove()
  }
}

/**
 * Canvas 转 Blob（Promise 封装）
 * @param canvas HTMLCanvasElement
 * @param type 图片 MIME 类型，默认 "image/png"
 * @param quality 图片质量 0-1（仅对 image/jpeg 等有效）
 */
export function canvasToBlob(
  canvas: HTMLCanvasElement,
  type: string = "image/png",
  quality?: number,
): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => {
        if (b) resolve(b)
        else reject(new Error(`Canvas toBlob 失败 (${type})`))
      },
      type,
      quality,
    )
  })
}

/**
 * 复制图片到剪贴板（使用 Clipboard API）
 * @param blob 图片 Blob 数据（PNG/JPEG 等）
 * @returns 是否复制成功
 */
export async function copyImageToClipboard(blob: Blob): Promise<boolean> {
  try {
    if (navigator.clipboard?.write) {
      await navigator.clipboard.write([
        new ClipboardItem({ [blob.type]: blob }),
      ])
      return true
    }
    return false
  } catch {
    return false
  }
}

/**
 * 简单 HTML 转义，防止 XSS 注入
 * 将 < > & " ' 转为对应的 HTML 实体
 * @param text 原始文本
 * @returns 转义后的安全文本
 */
export function simpleHtmlEscape(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#x27;")
}

/**
 * 获取思源编辑器中当前光标所在的块 ID。
 * 优先使用 window.getSelection()（最可靠，不依赖 CSS 类名实现细节，
 * 且不会误取非活跃分屏中的选中残留），CSS 类选择器作为降级方案。
 * @returns 块 ID，获取失败返回 null
 */
export function getCurrentBlockId(): string | null {
  // 首选: window.getSelection() 精确获取光标位置
  const selection = window.getSelection()
  if (selection && selection.rangeCount > 0) {
    const range = selection.getRangeAt(0)
    let node: Node | null = range.startContainer

    while (node) {
      if (node instanceof Element) {
        const nodeId = node.getAttribute("data-node-id")
        const dataType = node.getAttribute("data-type")
        if (nodeId && dataType) return nodeId
      }
      node = node.parentNode
    }
  }

  // 降级: 当前选中的块
  const selectedBlock = document.querySelector(".protyle-wysiwyg--select")
  if (selectedBlock) {
    return selectedBlock.getAttribute("data-node-id")
  }

  return null
}

/**
 * 通过思源 URI 协议打开指定块/文档（在新窗口聚焦该文档）。
 * 收敛各 feature 中复制粘贴的 window.open(`siyuan://blocks/${id}`) 写法。
 * @param blockId 块或文档 ID，空值直接返回不动作
 */
export function openBlock(blockId: string): void {
  if (!blockId) return
  window.open(`siyuan://blocks/${blockId}`)
}

/**
 * 在系统浏览器打开 http(s) 链接（Electron 走 shell.openExternal，降级 window.open）。
 * 收敛各 feature 中重复的「shell.openExternal + window.open 兜底」写法。
 * @param url 仅接受 http/https，其余协议直接忽略
 */
export async function openExternalUrl(url: string): Promise<void> {
  if (!/^https?:\/\//i.test(url)) return
  const shell = getElectronModules()?.shell
  if (shell?.openExternal) {
    try {
      await shell.openExternal(url)
      return
    } catch {
      // 打开失败时降级到 window.open
    }
  }
  window.open(url, "_blank", "noopener,noreferrer")
}
