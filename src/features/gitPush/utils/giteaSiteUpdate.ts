// Gitea 站点换址时改写项目仓库链接与 git remote 的纯 URL 规则
import { normalizeGiteaSiteUrl, resolveGiteaSiteUrl } from "./platform"

function hostnameKey(hostname: string): string {
  return hostname.toLowerCase().replace(/^\[|\]$/g, "")
}

function trimTrailingSlash(pathname: string): string {
  return pathname.replace(/\/+$/, "")
}

function joinRepoPath(newBasePath: string, relativePath: string): string {
  const base = trimTrailingSlash(newBasePath)
  if (!base) return relativePath || "/"
  if (!relativePath || relativePath === "/") return base
  return `${base}${relativePath.startsWith("/") ? relativePath : `/${relativePath}`}`
}

/**
 * 改写 http/https 地址：只处理主机等于旧站点且路径属于旧站点根路径的地址。
 * 保留旧地址的用户名/密码（自建 Gitea 常见 token 远程），路径按新旧站点根路径迁移。
 */
function rewriteHttpUrl(rawUrl: string, oldSite: URL, newSite: URL): string | null {
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    return null
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null
  if (hostnameKey(parsed.hostname) !== hostnameKey(oldSite.hostname)) return null
  if (parsed.search || parsed.hash) return null

  const oldBasePath = trimTrailingSlash(oldSite.pathname)
  let relativePath = parsed.pathname
  if (oldBasePath) {
    if (parsed.pathname === oldBasePath) relativePath = ""
    else if (parsed.pathname.startsWith(`${oldBasePath}/`)) relativePath = parsed.pathname.slice(oldBasePath.length)
    else return null
  }

  const target = new URL(newSite.origin)
  if (parsed.username) target.username = parsed.username
  if (parsed.password) target.password = parsed.password
  target.pathname = joinRepoPath(newSite.pathname, relativePath)
  return target.toString()
}

/** 改写 ssh:// / git://：只替换主机名，保留用户、端口与 SSH 路径（SSH 路径不跟随 Web 子路径） */
function rewriteSshUrl(rawUrl: string, oldSite: URL, newSite: URL): string | null {
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    return null
  }
  if (parsed.protocol !== "ssh:" && parsed.protocol !== "git:") return null
  if (hostnameKey(parsed.hostname) !== hostnameKey(oldSite.hostname)) return null
  if (parsed.search || parsed.hash) return null
  const target = new URL(rawUrl)
  target.hostname = newSite.hostname
  return target.toString()
}

/**
 * 改写 scp 短形式（git@host:owner/repo.git）：只替换主机名，保留 user 与仓库路径。
 * 与 ssh:// 同理，不把 Web 子路径拼进 SSH 路径。
 */
function rewriteScpUrl(rawUrl: string, oldSite: URL, newSite: URL): string | null {
  const match = rawUrl.trim().match(/^(?:([^@/\s]+)@)?(\[[^\]]+\]|[^:/\s]+):(.+)$/)
  if (!match) return null
  const [, user, host, path] = match
  if (hostnameKey(host) !== hostnameKey(oldSite.hostname)) return null
  return `${user ? `${user}@` : ""}${newSite.hostname}:${path}`
}

function sitePair(oldSiteUrl: string, newSiteUrl: string): { oldSite: URL, newSite: URL } | null {
  const newNormalized = normalizeGiteaSiteUrl(newSiteUrl)
  if (!newNormalized) return null
  const oldNormalized = resolveGiteaSiteUrl(oldSiteUrl)
  if (oldNormalized === newNormalized) return null
  try {
    return { oldSite: new URL(oldNormalized), newSite: new URL(newNormalized) }
  } catch {
    return null
  }
}

/**
 * 把项目的 Gitea 浏览器链接迁移到新站点；保留仓库路径与 .git 后缀。
 * 只处理 http/https 且主机属于旧站点的链接；其他地址返回 null（不猜测、不改写）。
 */
export function rewriteGiteaSiteLink(rawUrl: string, oldSiteUrl: string, newSiteUrl: string): string | null {
  const sites = sitePair(oldSiteUrl, newSiteUrl)
  if (!sites) return null
  return rewriteHttpUrl(rawUrl.trim(), sites.oldSite, sites.newSite)
}

/**
 * 把 git remote 地址迁移到新站点：https 按新旧站点子路径同步；ssh/git/scp 只换主机。
 * 主机不是旧站点、协议不支持或带查询参数/锚点时不改写。
 */
export function rewriteGiteaSiteRemoteUrl(rawUrl: string, oldSiteUrl: string, newSiteUrl: string): string | null {
  const sites = sitePair(oldSiteUrl, newSiteUrl)
  if (!sites) return null
  const input = rawUrl.trim()
  if (!input) return null
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(input)) {
    let parsed: URL
    try {
      parsed = new URL(input)
    } catch {
      return null
    }
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return rewriteHttpUrl(input, sites.oldSite, sites.newSite)
    }
    return rewriteSshUrl(input, sites.oldSite, sites.newSite)
  }
  return rewriteScpUrl(input, sites.oldSite, sites.newSite)
}
