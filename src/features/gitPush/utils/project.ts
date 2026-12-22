// gitPush 项目查找/排序、多设备路径解析与本地·网页打开（纯函数，无响应式依赖）
import type { Ref } from "vue"
// 直连 types/storage 而非 "../types" 桶：桶含 GitPushManager 等运行时模块（需 require 运行时
// siyuan 包），会使本纯函数模块无法在 Node 单测环境加载，进而拖累 reportMetrics 等被测模块。
import type { GitProject } from "../types/storage"
import { PLATFORM_META } from "../types/meta"
import { openExternalUrl } from "@/utils/domUtils"
import { getElectronModules, getNodeFsPathOs } from "@/utils/nodeModules"

/** 按 ID 查找项目（消除散落在各处的 projects.value.find 重复） */
export function findProject(projects: Ref<GitProject[]>, id: string): GitProject | undefined {
  return projects.value.find((p) => p.id === id)
}

/** 按 ID 查找项目索引（消除散落在各处的 projects.value.findIndex 重复），未找到返回 -1 */
export function findProjectIndex(projects: Ref<GitProject[]>, id: string): number {
  return projects.value.findIndex((p) => p.id === id)
}

/** 按 ID 查找项目，未找到时抛错（错误文案经 handleGitOp/safeGitOp 展示给用户） */
export function requireProject(projects: Ref<GitProject[]>, id: string): GitProject {
  const project = findProject(projects, id)
  if (!project) throw new Error("项目未找到")
  return project
}

/**
 * 把「重新探测后的项目快照」同步回列表 —— 仅当远程映射（4 个 *Remote 字段）真的变化时才替换。
 *
 * 两处调用同一语义：`scheduler.refreshRemote`（请求前先刷 `git remote -v`）与
 * `useRemoteMappingRefresh`（`.git/config` 变化时自愈）。此前各写一份 findIndex + 字段比对，
 * 容易一处改了另一处忘。
 *
 * ⚠️ 按调用方给的 `id` 定位，而不是 `updated.id`：探测结果可能已过期
 * （并发删除/重建），必须只在「当前列表确有这个 id」时才回写。
 *
 * @returns 新数组（引用已换，Vue 可追踪）；映射未变或项目不在列表时返回 null，
 *   调用方据此跳过渲染与「映射变了才重查状态」的后续动作。
 *   返回项只取 updated 的四个远程字段：探测返回的是整份旧快照，不能拿它覆盖
 *   探测期间刚发生的收藏、改名等编辑。
 */
export function applyRemoteMapping(
  list: readonly GitProject[],
  id: string,
  updated: GitProject,
): GitProject[] | null {
  const index = list.findIndex((p) => p.id === id)
  if (index === -1) return null
  const current = list[index]
  const changed = PLATFORM_META.some((pm) => current[pm.remoteProp] !== updated[pm.remoteProp])
  if (!changed) return null
  const next = [...list]
  const merged: GitProject = { ...current }
  for (const pm of PLATFORM_META) {
    merged[pm.remoteProp] = updated[pm.remoteProp]
  }
  next[index] = merged
  return next
}

/** 规范化路径用于去重比较（统一斜杠 + 去除末尾斜杠 + 小写） */
export function normalizePathForDedup(p: string): string {
  return p.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase()
}

/** 收集项目的全部路径（主路径 + 多设备备选路径），已做去重规范化 */
export function getAllProjectPathsForDedup(project: GitProject): string[] {
  return [project.path, ...(project.localPaths || [])].map(normalizePathForDedup)
}

/**
 * 在现有项目中查找与给定路径集合重叠的项目（主路径、备选路径都算）。
 * 新增与克隆预检共用这一处口径，避免 UI 与存储各写一份判重。
 */
export function findProjectByAnyPath(projects: readonly GitProject[], paths: readonly string[]): GitProject | undefined {
  const keys = new Set(paths.map(normalizePathForDedup).filter(Boolean))
  return projects.find((project) =>
    getAllProjectPathsForDedup(project).some((key) => keys.has(key)),
  )
}

/** 新增项目时的重复路径错误（UI 直接展示；预检与最终写入使用同一句话） */
export function duplicateProjectMessage(project: GitProject): string {
  return `项目路径已存在："${project.name}"（${project.path}）`
}

/**
 * 全局排序：starred 优先 → name。
 * ⚠️ 刻意不用 lastActivity 参与排序：提交/修正/刷新日志等操作会经 recordCommitActivity
 * 回写 lastActivity，若作为排序键会让正在操作的卡片实时跳到分组最前，打断用户位置感；
 * 活动时间仅保留持久化与卡片活跃度徽章展示两个用途。
 */
export function sortProjects(list: GitProject[]): GitProject[] {
  return [...list].sort((a, b) => {
    if (!!a.starred !== !!b.starred) return a.starred ? -1 : 1
    return a.name.localeCompare(b.name)
  })
}

/** 获取当前设备电脑名（os.hostname），非 Electron 环境降级返回空串 */
export function getCurrentDeviceName(): string {
  try {
    return getNodeFsPathOs()?.os.hostname() || ""
  } catch {
    return ""
  }
}

/**
 * 从候选路径列表中解析当前设备上实际存在的首个路径（供编辑弹窗基于实时表单行重新检测远程）。
 * 与 resolveValidPath 不同：它不依赖已持久化的 GitProject，而是直接反映实时编辑中的路径。
 * 默认（strict=false）：皆不存在时降级返回首个非空路径；均为空返回空串。
 * strict=true：仅接受实际存在的路径；皆不存在时返回空串（调用方用于拒绝执行 git 写操作）。
 */
export function resolveValidPathFromPaths(paths: string[], opts?: { strict?: boolean }): string {
  const candidates = paths.map((p) => p.trim()).filter(Boolean)
  if (candidates.length === 0) { return "" }
  const fs = getNodeFsPathOs()?.fs
  if (fs) {
    for (const p of candidates) {
      try {
        if (fs.existsSync(p)) { return p }
      } catch { /* skip */ }
    }
  }
  return opts?.strict ? "" : candidates[0]
}

/**
 * 解析项目的有效本地路径（跨电脑适配核心）
 * 按优先级依次检测：主路径 path → localPaths 列表
 * 返回当前设备上实际存在的第一个路径；若皆不可用则降级返回主路径
 */
export function resolveValidPath(project: Pick<GitProject, "path" | "localPaths">): string {
  return resolveValidPathWithSource(project).path
}

/**
 * 获取当前项目使用的有效路径（带标记信息）
 * 返回 { path, source } 其中 source 指示路径来源
 */
export function resolveValidPathWithSource(
  project: Pick<GitProject, "path" | "localPaths">,
): { path: string, source: "primary" | "alternate" | "fallback" } {
  const modules = getNodeFsPathOs()
  const { fs } = modules || {}
  if (fs) {
    // 优先检测主路径
    try {
      if (fs.existsSync(project.path)) {
        return {
          path: project.path,
          source: "primary",
        }
      }
    } catch { /* skip */ }
    // 逐一检测备选路径
    if (project.localPaths) {
      for (const p of project.localPaths) {
        try {
          if (fs.existsSync(p)) {
            return {
              path: p,
              source: "alternate",
            }
          }
        } catch { /* skip */ }
      }
    }
  }
  // 降级
  return {
    path: project.path,
    source: "fallback",
  }
}

/** 将 git URL 转为浏览器可访问的 web URL */
export function gitUrlToWebUrl(url: string): string {
  // https://github.com/user/repo.git → https://github.com/user/repo
  if (url.startsWith("https://") || url.startsWith("http://")) {
    return url.replace(/\.git$/, "")
  }
  // git@github.com:user/repo.git → https://github.com/user/repo
  const sshMatch = url.match(/^git@([^:]+):(.+?)(?:\.git)?$/)
  if (sshMatch) {
    return `https://${sshMatch[1]}/${sshMatch[2]}`
  }
  return url
}

/** 在文件管理器中打开本地路径（统一走 getElectronModules 入口，浏览器环境无能力打开本地文件夹） */
export async function openLocalPath(path: string): Promise<void> {
  await getElectronModules()?.shell?.openPath(path)
}

/**
 * 在文件管理器中**定位并选中**该文件（资源管理器 / Finder 会高亮条目）。
 *
 * 与 `openLocalPath(所在目录)` 的区别是「打开目录」vs「选中文件」——
 * 后者是用户点「在文件管理器中显示」时的预期语义。
 * @returns 是否已接管；无 Electron shell 能力时返回 false，调用方应降级为打开所在目录
 */
export function revealLocalPath(path: string): boolean {
  const shell = getElectronModules()?.shell
  if (!shell || typeof shell.showItemInFolder !== "function") return false
  shell.showItemInFolder(path)
  return true
}

/** 在浏览器中打开远程仓库网页（Electron 用系统浏览器，降级 window.open） */
export async function openRepoWebUrl(url: string): Promise<void> {
  await openExternalUrl(gitUrlToWebUrl(url))
}
