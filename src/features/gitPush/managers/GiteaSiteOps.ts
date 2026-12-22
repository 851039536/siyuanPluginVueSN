// Gitea 站点换址：扫描仍指向旧站点的项目链接/git remote，并在用户确认后迁移
import type {
  GiteaSiteProjectUpdate,
  GiteaSiteRemoteChange,
  GiteaSiteUnreadableProject,
  GiteaSiteUpdateFailure,
  GiteaSiteUpdatePlan,
  GiteaSiteUpdateResult,
} from "../types/giteaSiteUpdate"
import { getErrorMessage } from "@/utils/stringUtils"
import { normalizeGiteaSiteUrl, resolveGiteaSiteUrl } from "../utils/platform"
import { rewriteGiteaSiteLink, rewriteGiteaSiteRemoteUrl } from "../utils/giteaSiteUpdate"
import { redactUrlCredentials } from "../utils/redact"
import type { ProjectStore } from "./ProjectStore"
import type { RepoOps } from "./RepoOps"
import type { ProjectWriteLock } from "./ProjectWriteLock"

/**
 * 只读扫描：只有项目已保存过 Gitea 链接或远程映射的才检查，避免改设置时对所有仓库跑 git。
 * 实际远程地址在扫描时读取并写进计划，确认执行时再按 from 值复核，避免覆盖用户期间的手动修改。
 */
export class GiteaSiteOps {
  constructor(
    private store: ProjectStore,
    private repoOps: RepoOps,
    private writeLock: ProjectWriteLock,
  ) {}

  async scan(oldSiteInput: string, newSiteInput: string): Promise<GiteaSiteUpdatePlan> {
    const oldSiteUrl = resolveGiteaSiteUrl(oldSiteInput)
    const newSiteUrl = normalizeGiteaSiteUrl(newSiteInput)
    if (!newSiteUrl) throw new Error("Gitea 站点地址无效")
    if (oldSiteUrl === newSiteUrl) {
      return { oldSiteUrl, newSiteUrl, items: [], unreadable: [] }
    }

    const items: GiteaSiteProjectUpdate[] = []
    const unreadable: GiteaSiteUnreadableProject[] = []
    for (const project of await this.store.getProjects()) {
      // 没登记过 Gitea 链接/远程的项目不属于本次换址范围
      if (!project.giteaUrl && !project.giteaRemote) continue

      const linkTo = project.giteaUrl
        ? rewriteGiteaSiteLink(project.giteaUrl, oldSiteUrl, newSiteUrl)
        : null
      const link = linkTo && linkTo !== project.giteaUrl
        ? { from: project.giteaUrl!, to: linkTo }
        : undefined

      const remotes: GiteaSiteRemoteChange[] = []
      try {
        for (const remote of await this.store.detectRemotesStrict(project.path)) {
          // 同一主机上的其他官方平台远程不参与 Gitea 换址
          if (remote.isGithub || remote.isGitee || remote.isCnb) continue
          const to = rewriteGiteaSiteRemoteUrl(remote.url, oldSiteUrl, newSiteUrl)
          if (to && to !== remote.url) {
            remotes.push({ name: remote.name, from: remote.url, to })
          }
        }
      } catch {
        unreadable.push({ projectId: project.id, projectName: project.name })
      }

      if (link || remotes.length) {
        items.push({
          projectId: project.id,
          projectName: project.name,
          path: project.path,
          link,
          remotes,
        })
      }
    }
    return { oldSiteUrl, newSiteUrl, items, unreadable }
  }

  /**
   * 执行用户确认的计划：先复核当前值仍等于扫描时的 from，再写入；单项失败不阻断其他项目。
   * git remote 写操作全部经过项目写锁，且 remote 名称与地址分两步取当前值，避免并发串写。
   */
  async apply(plan: GiteaSiteUpdatePlan): Promise<GiteaSiteUpdateResult> {
    const result: GiteaSiteUpdateResult = {
      updatedProjectIds: [],
      updatedLinks: 0,
      updatedRemotes: 0,
      skipped: 0,
      failed: [],
    }

    for (const item of plan.items) {
      const current = await this.store.getProjectById(item.projectId)
      if (!current) {
        result.skipped += 1 + (item.link ? 1 : 0) + item.remotes.length
        continue
      }
      let touched = false
      const fail = (e: unknown) => {
        const failure: GiteaSiteUpdateFailure = {
          projectId: item.projectId,
          projectName: current.name,
          // git 报错可能回显带凭据的远程 URL，展示前先脱敏
          message: redactUrlCredentials(getErrorMessage(e) || "未知错误"),
        }
        result.failed.push(failure)
      }

      if (item.link) {
        if (current.giteaUrl !== item.link.from) {
          result.skipped += 1
        } else {
          try {
            const updated = await this.store.updateProjectMeta(item.projectId, { giteaUrl: item.link.to })
            if (updated) {
              result.updatedLinks += 1
              touched = true
            } else {
              result.skipped += 1
            }
          } catch (e) {
            fail(e)
          }
        }
      }

      if (item.remotes.length) {
        // 扫描后路径变了：不把旧路径的远程操作落在新仓库上
        if (current.path !== item.path) {
          result.skipped += item.remotes.length
        } else {
          for (const change of item.remotes) {
            try {
              const outcome = await this.writeLock.runExclusive(current.path, async () => {
                const liveUrl = (await this.repoOps.getRemoteUrl(current.path, change.name)).trim()
                if (liveUrl !== change.from.trim()) return "skipped" as const
                await this.repoOps.setRemoteUrl(current.path, change.name, change.to)
                return "updated" as const
              })
              if (outcome === "updated") {
                result.updatedRemotes += 1
                touched = true
              } else {
                result.skipped += 1
              }
            } catch (e) {
              fail(e)
            }
          }
        }
      }

      if (touched) result.updatedProjectIds.push(item.projectId)
    }
    return result
  }
}
