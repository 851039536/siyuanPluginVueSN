/**
 * 文档分析功能 - 发布操作共享工具
 */
import { showMessage } from "siyuan"
import { exportMdContent } from "@/api"
import { copyToClipboard } from "@/utils/domUtils"
import { escapeHtml, escapeRegExp } from "@/utils/stringUtils"
import type { PublishPromoteConfig } from "../types/index"
import { DEFAULT_PUBLISH_PROMOTE } from "../types/index"

/** 当前发布推广文案配置（模块级单例，由 PublishPanel 加载持久化配置后写入） */
let promoteConfig: PublishPromoteConfig = { ...DEFAULT_PUBLISH_PROMOTE }

/** 设置推广文案配置（复制内容底部是否追加/追加什么内容） */
export function setPromoteConfig(config: PublishPromoteConfig) {
  promoteConfig = { enabled: config.enabled, text: config.text }
}

/** 读取当前推广文案配置 */
export function getPromoteConfig(): PublishPromoteConfig {
  return { ...promoteConfig }
}

/** 根据配置生成 Markdown 版推广尾部（关闭或无文案时返回空串） */
export function buildPromoteFooterMd(config: PublishPromoteConfig): string {
  const text = config.text?.trim()
  if (!config.enabled || !text) return ""
  return `\n\n---\n\n**${text}**`
}

/** 根据配置生成 HTML 版推广尾部（关闭或无文案时返回空串；文本经 HTML 转义） */
export function buildPromoteFooterHtml(config: PublishPromoteConfig): string {
  const text = config.text?.trim()
  if (!config.enabled || !text) return ""
  const escaped = escapeHtml(text).replace(/\n/g, "<br>")
  return `<hr><p style="text-align:center;"><strong>${escaped}</strong></p>`
}

/**
 * 思源 exportMdContent 导出的文档属性 front matter（--- ... --- YAML 块）
 */
const FRONT_MATTER_RE = /^---\r?\n[\s\S]*?\r?\n---(?=\r?\n|$)/

/**
 * 剥离思源导出 Markdown 开头的文档属性 front matter（--- ... --- 块）
 * 无 front matter 时原样返回；剥离后清理前导空行
 */
export function stripFrontMatter(md: string): string {
  return md.replace(FRONT_MATTER_RE, "").replace(/^\r?\n+/, "")
}

/**
 * 组合最终发布用 Markdown：正文（去 front matter）+ 可选标题 + 推广尾部
 * 复制原文档与复制当前排版草稿共用，避免两处标题/推广规则漂移
 */
export function buildPublishMarkdown(content: string, title: string, config: PublishPromoteConfig): string {
  const stripped = stripFrontMatter(content || "")
  const titleHeading = title.trim()
  // 正文首块已是 "# {title}" 标题时不再拼接前缀，避免标题重复
  const titleRe = titleHeading ? new RegExp(`^#\\s+${escapeRegExp(titleHeading)}(?:\\s|$)`) : null
  const startsWithTitle = titleRe ? titleRe.test(stripped) : false
  const combined = startsWithTitle ? stripped : (titleHeading ? `# ${titleHeading}\n\n${stripped}` : stripped)
  return combined.trim() ? combined + buildPromoteFooterMd(config) : combined
}

/** 把已组合好的发布文本写入剪贴板；失败时提示并返回 false */
async function copyPublishText(text: string, i18n: Record<string, string>): Promise<boolean> {
  try {
    const copied = await copyToClipboard(text)
    if (!copied) {
      showMessage(i18n.publishClipboardFailed, 3000, "error")
      return false
    }
    return true
  } catch {
    showMessage(i18n.publishClipboardFailed, 3000, "error")
    return false
  }
}

/**
 * 复制文档标题 + Markdown 内容到剪贴板（组合为 # title + 空行 + md；title 为空时仅复制正文）
 * 自动剥离思源文档属性 front matter；正文首块已是 "# {title}" 标题时不再重复拼接前缀
 * @param i18n docAnalysis 分片 i18n（提供 publishFetchFailed / publishClipboardFailed 文案）
 */
export async function copyDocForPublish(docId: string, title: string, i18n: Record<string, string>): Promise<boolean> {
  try {
    const result = await exportMdContent(docId)
    return await copyPublishText(buildPublishMarkdown(result?.content || "", title, promoteConfig), i18n)
  } catch {
    // 提示文案："获取文档内容失败，请重试"
    showMessage(i18n.publishFetchFailed, 3000, "error")
    return false
  }
}

/**
 * 复制当前排版草稿（含可选标题与推广尾部）到剪贴板
 * 与 copyDocForPublish 不同，本函数不重新读取原文档，编辑区内容就是发布内容
 */
export async function copyDraftForPublish(md: string, title: string, i18n: Record<string, string>): Promise<boolean> {
  return copyPublishText(buildPublishMarkdown(md, title, promoteConfig), i18n)
}

/**
 * 延迟打开外部 URL 发布平台
 * @param i18n docAnalysis 分片 i18n（提供 publishCopiedRedirect 文案）
 */
export function openExternalPublish(url: string, platformName: string, i18n: Record<string, string>, delay = 300) {
  // 提示文案："标题和内容已复制，即将跳转到 {platform}"
  showMessage(i18n.publishCopiedRedirect.replace("{platform}", platformName), 3000, "info")
  setTimeout(() => {
    window.open(url, "_blank")
  }, delay)
}
