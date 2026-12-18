/** 读取用于对比的文档 Markdown；只在事件确认时调用，不在列表渲染时调用。 */
import { exportMdContent, getBlockAttrs, getBlockKramdown } from "@/api"

/**
 * 仅清理思源给每个块附加的 IAL（如 `{: id="…" updated="…"}`），
 * 保留用户写的空白与 Markdown 语法。只在导出不可用时作为后备。
 */
export function stripKramdownIal(kramdown: string): string {
  return kramdown
    .split(/\r?\n/)
    .filter(line => !/^\s*\{:[^{}]*\}\s*$/.test(line))
    .map(line => line.replace(/\s*\{:[^{}\n]*\}\s*$/, ""))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
}

export interface ActivityMarkdownRead {
  text: string
  /** 抓取时文档的 updated；用于避免把稍后再次修改的正文标成上一版 */
  revision?: string
}

export async function readActivityMarkdown(docId: string): Promise<ActivityMarkdownRead | null> {
  let text: string | null = null
  try {
    const exported = await exportMdContent(docId as Parameters<typeof exportMdContent>[0])
    if (typeof exported?.content === "string") text = exported.content
  } catch (error) {
    console.warn("[statusBar] 导出文档正文失败，尝试 Kramdown:", error)
  }
  if (text === null) {
    try {
      const block = await getBlockKramdown(docId)
      if (typeof block?.kramdown === "string") text = stripKramdownIal(block.kramdown)
    } catch (error) {
      console.warn("[statusBar] 读取文档 Kramdown 失败:", error)
    }
  }
  if (text === null) return null
  try {
    const attrs = await getBlockAttrs(docId)
    const revision = typeof attrs?.updated === "string" && attrs.updated ? attrs.updated : undefined
    return { text, ...(revision ? { revision } : {}) }
  } catch {
    return { text }
  }
}
