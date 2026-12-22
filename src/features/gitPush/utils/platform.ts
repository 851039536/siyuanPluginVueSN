// gitPush 平台与远程仓库辅助（平台标志映射、远程识别、URL 归一化、推送需求判定）
import type { GitProject, GitRemoteInfo, RemotePushStatus, RemoteSyncKind } from "../types/storage"
// PlatformKey 与 PLATFORM_META 同属 meta.ts；直连纯模块（不经过 "../types" 桶）：
// 桶里的 `export { GitPushManager }` 是值导出，会把 "siyuan" 运行时依赖拉进 Node 单测环境
import type { PlatformKey } from "../types/meta"
import { DEFAULT_GITEA_SITE_URL, PLATFORM_META } from "../types/meta"
import { gitUrlToWebUrl } from "./project"

/** 平台 key → GitRemoteInfo 检测标志属性名映射（供 ProjectStore.applyRemotesToProject 等按检测标志匹配复用） */
export const PLATFORM_FLAG_BY_KEY: Record<PlatformKey, "isGithub" | "isGitee" | "isGitea" | "isCnb"> = {
  github: "isGithub",
  gitee: "isGitee",
  gitea: "isGitea",
  cnb: "isCnb",
}

/** 查找指定平台的首个命中远程（远程名等于平台 key，或平台检测标志命中） */
export function findPlatformRemote(remotes: GitRemoteInfo[], key: PlatformKey): GitRemoteInfo | undefined {
  const flagProp = PLATFORM_FLAG_BY_KEY[key]
  return remotes.find((r) => r.name === key || r[flagProp])
}

/**
 * 解析远程对应的平台元数据（按 GitRemoteInfo 检测标志匹配）。
 * 命中时返回 PLATFORM_META 条目（含统一 label/icon），用于让远程列表与仓库链接列表显示一致；
 * origin/upstream 等未识别为平台的自定义远程返回 undefined，由调用方回退显示原始远程名。
 */
export function resolveRemotePlatform(remote: GitRemoteInfo): typeof PLATFORM_META[number] | undefined {
  return PLATFORM_META.find((pm) => remote[PLATFORM_FLAG_BY_KEY[pm.key]])
}

/** 判断指定平台是否已存在于远程列表（远程名等于平台 key，或平台检测标志命中） */
export function hasPlatformRemote(remotes: GitRemoteInfo[], key: PlatformKey): boolean {
  return !!findPlatformRemote(remotes, key)
}

/** 向则项目是否配置了任何远程仓库 */
export function hasAnyRemote(project: GitProject): boolean {
  return PLATFORM_META.some((pm) => !!project[pm.remoteProp])
}

/** 平台对应的项目远程名字段（`githubRemote` / `giteeRemote` …） */
export type PlatformRemoteProp = typeof PLATFORM_META[number]["remoteProp"]

/**
 * 检测结果（`git remote -v`）→ 各平台应写入的远程名。
 *
 * 与 `ProjectStore.applyRemotesToProject` 同一口径（每个平台取首个检测标志命中的远程）。
 * 抽成纯函数是为了让「检测结果是否与已存映射一致」可判定：编辑弹窗与 config 监听据此
 * 决定要不要落盘/重查，避免无变化时白写一次项目 JSON、或每次打开弹窗都重载整个列表。
 */
export function resolveRemoteMapping(remotes: GitRemoteInfo[]): Partial<Record<PlatformRemoteProp, string>> {
  const mapping: Partial<Record<PlatformRemoteProp, string>> = {}
  for (const pm of PLATFORM_META) {
    const remote = remotes.find((r) => r[PLATFORM_FLAG_BY_KEY[pm.key]])
    if (remote) mapping[pm.remoteProp] = remote.name
  }
  return mapping
}

/** 分支名允许包含 `/`：保留分隔符，其余字符按 URL 规则编码（如 `#`、空格） */
function encodeRef(ref: string): string {
  return encodeURIComponent(ref).replace(/%2F/g, "/")
}

/**
 * 各平台 Compare 页面路径构造器（web 根之后的部分）。
 * CNB 未提供：其 Compare 路径与 Gitea 不保证一致，宁可不显示入口也不生成坏链接。
 */
const COMPARE_PATH_BUILDERS: Partial<Record<PlatformKey, (base: string, head: string) => string>> = {
  github: (base, head) => `/compare/${encodeRef(base)}...${encodeRef(head)}?expand=1`,
  gitee: (base, head) => `/compare/${encodeRef(base)}...${encodeRef(head)}`,
  gitea: (base, head) => `/compare/${encodeRef(base)}...${encodeRef(head)}`,
}

/**
 * 仓库地址 → 浏览器可用的 web 根（无尾斜杠）。
 * scp 短形式与 https 交给 gitUrlToWebUrl；`ssh://` 形式它不处理，这里单独归一化；
 * 其余协议（git:// 等）返回 null —— 不生成无法在浏览器打开的坏链接。
 */
export function resolveRepoWebRoot(repoUrl: string): string | null {
  const web = gitUrlToWebUrl(repoUrl)
  if (/^https?:\/\//i.test(web)) return web.replace(/\/+$/, "")
  const ssh = repoUrl.match(/^ssh:\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\/(.+?)(?:\.git)?\/?$/)
  return ssh ? `https://${ssh[1]}/${ssh[2].replace(/\/+$/, "")}` : null
}

/**
 * 归一化 Gitea 站点地址：只接受 http/https，保留端口与子路径，去掉尾部斜杠。
 * 空白或非法返回 null，由调用方分别处理「恢复默认」与「提示输入错误」。
 */
export function normalizeGiteaSiteUrl(raw: string): string | null {
  const input = raw.trim()
  if (!input) return null
  try {
    const parsed = new URL(input)
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null
    if (!parsed.hostname || parsed.username || parsed.password) return null
    if (parsed.search || parsed.hash) return null
    return `${parsed.protocol}//${parsed.host}${parsed.pathname.replace(/\/+$/, "")}`
  } catch {
    return null
  }
}

/** 读取生效的 Gitea 站点地址：空白/非法/历史坏值回退默认，避免平台菜单产生死链 */
export function resolveGiteaSiteUrl(stored: string | null | undefined): string {
  return normalizeGiteaSiteUrl(stored ?? "")
    ?? normalizeGiteaSiteUrl(DEFAULT_GITEA_SITE_URL)
    ?? DEFAULT_GITEA_SITE_URL
}

/** 平台官网入口地址：Gitea 跟随设置，其余平台仍用官方站点 */
export function platformWebUrl(key: PlatformKey, giteaSiteUrl?: string): string {
  const meta = PLATFORM_META.find((pm) => pm.key === key)
  if (!meta) return ""
  return key === "gitea" ? resolveGiteaSiteUrl(giteaSiteUrl) : meta.webUrl
}

/** 从 git 远程 URL 提取小写主机名（兼容 https、ssh:// 与 scp 短形式） */
function remoteHostname(rawUrl: string): string | null {
  const input = rawUrl.trim()
  if (!input) return null
  let parsedUrl = input
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(input)) {
    const scp = input.match(/^(?:[^@/\s]+@)?(\[[^\]]+\]|[^:/\s]+):(.+)$/)
    if (!scp) return null
    parsedUrl = `ssh://${scp[1]}/`
  }
  try {
    return new URL(parsedUrl).hostname.toLowerCase().replace(/^\[|\]$/g, "")
  } catch {
    return null
  }
}

/**
 * 远程 URL 的主机是否就是用户配置的 Gitea 站点。
 * 按主机名（忽略协议与端口）比较，让动态域名即使不含 `gitea` 字样也能被识别。
 */
export function isGiteaSiteHost(rawUrl: string, giteaSiteUrl?: string): boolean {
  const siteHost = remoteHostname(resolveGiteaSiteUrl(giteaSiteUrl))
  const remoteHost = remoteHostname(rawUrl)
  return !!siteHost && siteHost === remoteHost
}

/**
 * 构造「Compare / 创建 PR」深链。
 * 输入仓库 URL 可为 https / scp 短形式 / ssh://（经 resolveWebRoot 归一化）；
 * 任何缺失、协议不支持或平台不支持的组合返回 null。
 */
export function buildCompareUrl(
  platformKey: PlatformKey,
  repoUrl: string | undefined,
  baseBranch: string,
  headBranch: string,
): string | null {
  const builder = COMPARE_PATH_BUILDERS[platformKey]
  if (!builder) return null
  const base = baseBranch.trim()
  const head = headBranch.trim()
  if (!repoUrl?.trim() || !base || !head) return null
  const webRoot = resolveRepoWebRoot(repoUrl.trim())
  if (!webRoot) return null
  return `${webRoot}${builder(base, head)}`
}

/**
 * 归一化 git 仓库 URL（ssh/https/凭据/.git 后缀统一抹平为 host/path），
 * 两个 URL 归一化后相等即视为指向同一仓库（仓库链接一致性分析用）
 */
export function normalizeGitUrl(url: string): string {
  let s = url.trim().toLowerCase()
  if (!s) { return "" }
  // 剔除协议头（https:// / http:// / ssh:// / git://）
  s = s.replace(/^(?:https?|ssh|git):\/\//, "")
  // scp 短形式 git@host:path → host/path
  s = s.replace(/^([^/@]+@[^/:]+):/, "$1/")
  // 剔除凭据段 user(:pass)@
  s = s.replace(/^[^/@]+@/, "")
  // 去掉尾部 / 与 .git 后缀
  s = s.replace(/\/+$/, "").replace(/\.git$/, "")
  return s
}

/** 项目已配置的远程（平台 key + git 远程名）——供 getProjectRemoteNames 等复用同一形状 */
export interface ProjectRemoteName {
  key: PlatformKey
  name: string
}

/** 获取项目在指定平台上配置的远程名（未配置返回 undefined） */
export function getProjectRemoteName(project: GitProject, target: PlatformKey): string | undefined {
  const pm = PLATFORM_META.find((item) => item.key === target)
  return pm ? (project[pm.remoteProp] as string | undefined) : undefined
}

/** 获取项目已配置的远程名称列表（消除 4 处 for PLATFORM_META + project[pm.remoteProp] 重复模式） */
export function getProjectRemoteNames(project: GitProject): ProjectRemoteName[] {
  const result: ProjectRemoteName[] = []
  for (const pm of PLATFORM_META) {
    const name = project[pm.remoteProp] as string | undefined
    if (name) { result.push({ key: pm.key, name }) }
  }
  return result
}

/**
 * 后台「需同步」检查的远程顺序：国内直连平台优先（gitee → cnb → github → gitea）。
 *
 * 为什么不沿用 PLATFORM_META 顺序：该轮单项目预算 60s、单远程 20s，
 * github 排在最后能避免它把预算吃光、导致后续项目全被跳过。
 * 所有平台都会 fetch（不短路），顺序只决定预算耗尽前先完成谁。
 *
 * 与 UI 展示顺序无关：`getProjectRemoteNames` 仍按 PLATFORM_META，卡片不受影响。
 */
const BACKGROUND_CHECK_ORDER: Record<PlatformKey, number> = {
  gitee: 0,
  cnb: 1,
  github: 2,
  gitea: 3,
}

/** 按后台检查优先级排序（返回副本，不修改 getProjectRemoteNames 的结果） */
export function orderRemotesForBackgroundCheck(project: GitProject): ProjectRemoteName[] {
  const rank = (key: PlatformKey): number => BACKGROUND_CHECK_ORDER[key]
  return [...getProjectRemoteNames(project)].sort((a, b) => rank(a.key) - rank(b.key))
}

/** 平台 key → 展示名（缺失/未识别时回落为 key 原文）。
 * 消除 ProjectCard / useRemoteProgress / PendingProjectsSection 等多处
 * `PLATFORM_META.find(pm => pm.key === key)?.label ?? key` 的重复写法。 */
export function platformLabel(key: string): string {
  return PLATFORM_META.find((pm) => pm.key === key)?.label ?? key
}

/** 是否存在待推送的本地提交（noUpstream 场景下 ahead 已由 checkPushStatus 填为本地提交总数） */
export function hasUnpushedCommits(rs: RemotePushStatus): boolean {
  return rs.ahead > 0
}

/**
 * 单远程推送状态 → 视图分类（徽章 / 统计 / 一致性分析的唯一分类真源）。
 *
 * 优先级：错误 > 分叉 > 领先 > 落后 > 已同步。
 * 分叉必须排在领先之前，否则配色会被 ahead 抢先；错误必须最先判断，
 * 否则检查失败（ahead/behind 都是 0）会静默显示成「已同步」。
 */
export function classifyRemoteSync(rs: RemotePushStatus): RemoteSyncKind {
  if (rs.error) return "error"
  if (!rs.noUpstream && rs.ahead > 0 && rs.behind > 0) return "diverged"
  if (hasUnpushedCommits(rs)) return "ahead"
  if (rs.behind > 0) return "behind"
  return "synced"
}

/**
 * 纯粹的 ahead/behind 计数 → 四态分类（一致性分析等只拿到数字的调用方用）。
 * `diverged` 优先于单侧，理由同上。
 */
export function classifyAheadBehind(ahead: number, behind: number): "synced" | "ahead" | "behind" | "diverged" {
  if (ahead > 0 && behind > 0) return "diverged"
  if (ahead > 0) return "ahead"
  if (behind > 0) return "behind"
  return "synced"
}

/**
 * 是否可能仍有内容需要推送：远程分支尚未建立时也放行尝试。
 * ⚠️ 与 hasUnpushedCommits 的分工：本判据用于「允许尝试 / 是否跳过」，空仓库（ahead=0 且 noUpstream）
 * 仍可能因 ahead 计数失败而需要一次真实尝试，故不能只看 ahead；计数展示一律用 hasUnpushedCommits。
 */
export function mayAttemptPush(rs: RemotePushStatus): boolean {
  return rs.noUpstream || hasUnpushedCommits(rs)
}
