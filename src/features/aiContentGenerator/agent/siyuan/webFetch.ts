// 网页抓取的纯函数护栏（不依赖 @/api，便于 Node 单测）：
// - URL 只允许 http/https，且拒绝 loopback/内网/链路本地/单标签主机（降低 SSRF 风险）；
// - HTML → 纯文本（去脚本/样式/标签），供模型阅读。

export type SafeUrlResult =
  | { ok: true, url: URL }
  | { ok: false, reason: string }

const IPV4_LITERAL = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/

/** 私有/保留 IPv4 段（首字节或前两字节判断） */
function isPrivateIpv4(hostname: string): boolean {
  const match = IPV4_LITERAL.exec(hostname)
  if (!match) return false
  const octets = match.slice(1, 5).map((part) => Number(part))
  if (octets.some((value) => Number.isNaN(value) || value > 255)) return true

  const [a, b] = octets
  if (a === 0 || a === 10 || a === 127) return true
  if (a === 169 && b === 254) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 192 && b === 168) return true
  if (a === 100 && b >= 64 && b <= 127) return true
  if (a === 198 && (b === 18 || b === 19)) return true
  if (a >= 224) return true
  return false
}

function isPrivateIpv6(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase()
  if (host === "::1" || host === "::") return true
  if (host.startsWith("fe80:") || host.startsWith("fc") || host.startsWith("fd")) return true
  // IPv4-mapped：::ffff:127.0.0.1
  const mapped = /::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(host)
  return mapped ? isPrivateIpv4(mapped[1]) : false
}

/** 判断 URL 是否允许被 web_fetch 抓取 */
export function isSafeFetchUrl(raw: string): SafeUrlResult {
  const input = typeof raw === "string" ? raw.trim() : ""
  if (!input) return { ok: false, reason: "缺少 url。" }

  let url: URL
  try {
    url = new URL(input)
  } catch {
    return { ok: false, reason: "url 格式不合法。" }
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { ok: false, reason: "只允许 http/https 地址。" }
  }
  if (url.username || url.password) {
    return { ok: false, reason: "不允许在 url 中携带用户名或密码。" }
  }

  const hostname = url.hostname.toLowerCase()
  if (!hostname) return { ok: false, reason: "缺少主机名。" }
  if (hostname === "localhost" || hostname.endsWith(".localhost") || hostname.endsWith(".local") || hostname.endsWith(".internal")) {
    return { ok: false, reason: "不允许抓取本机/内网地址。" }
  }
  if (hostname.startsWith("[") || hostname.includes(":")) {
    if (isPrivateIpv6(hostname)) return { ok: false, reason: "不允许抓取本机/内网地址。" }
  } else if (isPrivateIpv4(hostname)) {
    return { ok: false, reason: "不允许抓取本机/内网地址。" }
  } else if (!hostname.includes(".")) {
    return { ok: false, reason: "主机名缺少域名后缀，已拒绝。" }
  }

  return { ok: true, url }
}

const BLOCK_TAGS = /<(script|style|noscript|template|svg|canvas)[\s\S]*?<\/\1>/gi
const BREAK_TAGS = /<\/(p|div|section|article|header|footer|li|tr|h[1-6]|blockquote|pre)>/gi
const BR_TAGS = /<br\s*\/?>/gi

/** HTML → 纯文本：去脚本样式、保留段落换行、解码常见实体 */
export function htmlToText(html: string): string {
  if (!html) return ""
  let text = html.replace(BLOCK_TAGS, " ")
  text = text.replace(BR_TAGS, "\n")
  text = text.replace(BREAK_TAGS, "\n")
  text = text.replace(/<[^>]+>/g, " ")
  text = text
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, "\"")
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
  text = text.replace(/[ \t\f\v]+/g, " ").replace(/\n{3,}/g, "\n\n")
  return text.split("\n").map((line) => line.trim()).join("\n").trim()
}
