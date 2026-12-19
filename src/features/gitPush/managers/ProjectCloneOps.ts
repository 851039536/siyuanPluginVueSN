// 从仓库链接克隆并首次添加项目：预检、克隆、落库的编排（不含 UI 状态）
import type { GitProject } from "../types/storage"
import type { ProjectClonePhase } from "../types/projectAdd"
import { getErrorMessage } from "@/utils/stringUtils"
import { UNGROUPED_ID } from "../types/storage"
import { createCloneAbortError } from "../utils/cloneSource"
import { duplicateProjectMessage, normalizePathForDedup } from "../utils/project"
import type { ProjectStore } from "./ProjectStore"
import type { RepoOps } from "./RepoOps"

export interface CloneAndAddProjectInput {
  /** 用户确认的项目名称（可与克隆目录名不同） */
  name: string
  categoryId: string
  /** 克隆到的父目录（必须已存在且为绝对路径） */
  parentDir: string
  /** 用户粘贴的 Git 仓库地址 */
  url: string
  /** 覆盖克隆阶段；克隆成功进入落库阶段后不再允许取消 */
  signal?: AbortSignal
}

export class ProjectCloneOps {
  private repoOps: RepoOps
  private store: ProjectStore
  /** 归一化目标路径 → 进行中的克隆；防止两个入口同时写同一个最终目录 */
  private inFlight = new Set<string>()

  constructor(repoOps: RepoOps, store: ProjectStore) {
    this.repoOps = repoOps
    this.store = store
  }

  /**
   * 克隆仓库成功后才创建项目记录。
   *
   * 判重先做一次只读预检（避免白下载），最终仍由 `ProjectStore.addProject` 在串行写入区内
   * 再判一次。克隆成功但落库失败时保留完整目录，并在错误里给出路径供本地页签接管。
   */
  async cloneAndAddProject(
    input: CloneAndAddProjectInput,
    onOutput?: (chunk: string) => void,
    onPhase?: (phase: ProjectClonePhase) => void,
  ): Promise<GitProject> {
    const name = input.name.trim()
    if (!name) throw new Error("项目名称不能为空")
    const plan = this.repoOps.planClone(input.parentDir, input.url)
    const key = normalizePathForDedup(plan.targetPath)
    if (this.inFlight.has(key)) throw new Error("该目录正在克隆，请等待当前任务完成")
    this.inFlight.add(key)
    try {
      const duplicate = await this.store.findProjectByPaths([plan.targetPath])
      if (duplicate) throw new Error(duplicateProjectMessage(duplicate))
      onPhase?.("cloning")
      const path = await this.repoOps.cloneRepo(plan.parentDir, plan.url, onOutput, input.signal)
      // 克隆返回与进入落库之间不能再被取消（取消窗口到 rename 成功为止）
      if (input.signal?.aborted) {
        this.repoOps.discardClonedRepository(path)
        throw createCloneAbortError()
      }
      onPhase?.("adding")
      try {
        return await this.store.addProject(name, path, input.categoryId || UNGROUPED_ID)
      } catch (error: unknown) {
        throw new Error(
          `仓库已克隆到 "${path}"，但未能加入项目：${getErrorMessage(error) || "保存失败"}`,
        )
      }
    } finally {
      this.inFlight.delete(key)
    }
  }
}
