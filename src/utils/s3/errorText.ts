/**
 * S3 错误文本摘要（共享层，纯函数、零文案依赖）
 *
 * S3 兼容存储的异常响应体不一定是标准 `<Error>` XML：反代/Gateway 常返回整页 HTML
 * （502 Bad Gateway 等），普通纯文本也可能带上很长的说明。直接把这些响应体塞进
 * showMessage / 面板 / 控制台，会把错误信息撑成一大段。所有展示与日志出口统一经
 * 这里收成一行短摘要，避免「服务器没开」这类预期内的失败刷屏。
 */

/** 错误摘要的最大字符数（超出部分以 … 结尾） */
export const S3_ERROR_SUMMARY_MAX_LENGTH = 200

/** 单行化并截断错误文本；保留原文的开头，换行与连续空白折叠成一个空格 */
export function compactS3ErrorText(
  text: string,
  maxLength: number = S3_ERROR_SUMMARY_MAX_LENGTH,
): string {
  const normalized = text.replace(/\s+/g, " ").trim()
  if (maxLength <= 0 || normalized.length <= maxLength) {
    return normalized
  }
  // 按码点截断，避免从 UTF-16 代理对中间切断（例如 emoji）
  const chars = Array.from(normalized)
  return `${chars.slice(0, maxLength).join("").trimEnd()}…`
}

/** 反转义错误页/错误消息里常见的 HTML 实体 */
function decodeErrorEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, "\"")
    .replace(/&#0*39;|&apos;/gi, "'")
    .replace(/&amp;/gi, "&")
}

/** 去掉标签与脚本/样式正文，避免 HTML 错误页把整页内容带进摘要 */
function stripHtmlTags(html: string): string {
  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
}

/**
 * 把 S3 非标准错误响应体收成短文本：
 * - HTML 有 `<title>` 时取标题（如 "502 Bad Gateway"）；
 * - 没有标题的整页 HTML 去标签后取正文；
 * - 其它（含 XML）按纯文本折叠空白并截断。
 */
export function summarizeS3ErrorBody(
  body: string,
  maxLength: number = S3_ERROR_SUMMARY_MAX_LENGTH,
): string {
  const trimmed = body.trim()
  if (!trimmed) {
    return "(empty body)"
  }
  const titleMatch = /<title(?:\s[^>]*)?>([\s\S]*?)<\/title>/i.exec(trimmed)
  if (titleMatch) {
    const title = compactS3ErrorText(
      decodeErrorEntities(stripHtmlTags(titleMatch[1])),
      maxLength,
    )
    if (title) {
      return title
    }
  }
  if (/<html[\s>]|<!doctype\s+html/i.test(trimmed)) {
    const text = compactS3ErrorText(
      decodeErrorEntities(stripHtmlTags(trimmed)),
      maxLength,
    )
    if (text) {
      return text
    }
  }
  return compactS3ErrorText(trimmed, maxLength)
}

/**
 * 把任意错误 message 收成一行摘要：空串保持为空串（便于调用方回退），
 * HTML 错误页按 summarizeS3ErrorBody 去标签取 title/正文，其余折叠空白并截断。
 */
export function summarizeS3ErrorText(
  text: string,
  maxLength: number = S3_ERROR_SUMMARY_MAX_LENGTH,
): string {
  if (!text.trim()) {
    return ""
  }
  return summarizeS3ErrorBody(text, maxLength)
}

/**
 * 同一错误文本的日志闸门：首次放行，内容变化再放行，成功后 reset 允许下次失败重新记录。
 * 用于后台轮询/自动重试场景，避免同一个失败反复刷控制台。
 */
export interface ErrorLogGate {
  /** 需要输出时返回 true（并记住这条文本） */
  shouldLog: (message: string) => boolean
  /** 状态恢复成功，清空上次失败记忆 */
  reset: () => void
}

export function createErrorLogGate(): ErrorLogGate {
  let lastMessage: string | null = null
  return {
    shouldLog(message: string): boolean {
      if (message === lastMessage) {
        return false
      }
      lastMessage = message
      return true
    },
    reset(): void {
      lastMessage = null
    },
  }
}
