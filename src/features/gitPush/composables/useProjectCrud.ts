// Git 项目增删改查与持久化存储
import type {
  GitProject,
  GitPushManager,
  ProjectCategory,
  ProjectMetaPatch,
  ProjectPathExtras,
} from "../types"
import type { CloneAndAddProjectInput } from "../managers/ProjectCloneOps"
import type { ProjectClonePhase } from "../types/projectAdd"
import { reactive, ref } from "vue"
import { showMessage } from "siyuan"
import { findProject, findProjectIndex } from "../utils"
import { UNGROUPED_ID } from "../types"
import { getErrorMessage } from "@/utils/stringUtils"

export function useProjectCrud(manager: GitPushManager) {
  const projects = ref<GitProject[]>([])
  const categories = ref<ProjectCategory[]>([])
  const allTags = ref<string[]>([])
  /** 正在保存的收藏目标值（id → 用户最后确认的目标）；也供卡片显示保存中、重载时覆盖旧磁盘值 */
  const starSaving = reactive(new Map<string, boolean>())
  /** 每个项目的收藏点击/落定版本；列表读取跨过变化时，不能拿读到的旧星标覆盖当前界面 */
  const starRevisions = new Map<string, number>()

  async function loadProjects() {
    categories.value = await manager.getCategories()
    const revisionsAtRead = new Map(starRevisions)
    const loaded = await manager.getProjects()
    // 读取期间可能还有未完成的收藏写入：磁盘仍是旧值，但界面不能把用户刚点的目标闪回去。
    projects.value = loaded.map((project) => {
      if (starSaving.has(project.id)) {
        return { ...project, starred: starSaving.get(project.id) }
      }
      if ((starRevisions.get(project.id) ?? 0) !== (revisionsAtRead.get(project.id) ?? 0)) {
        const current = findProject(projects, project.id)
        if (current) return { ...project, starred: current.starred }
      }
      return project
    })
    allTags.value = await manager.getAllTags()
  }

  async function addProject(name: string, path: string, categoryId = UNGROUPED_ID, tags?: string[], extras?: ProjectPathExtras) {
    const project = await manager.addProject(name, path, categoryId, tags, extras)
    projects.value = [...projects.value, project]
    if (tags && tags.length > 0) allTags.value = await manager.getAllTags()
    return project
  }

  /** 克隆成功后把项目追加到当前列表；编排、判重和失败清理都在 manager 内 */
  async function addClonedProject(
    input: CloneAndAddProjectInput,
    onOutput?: (chunk: string) => void,
    onPhase?: (phase: ProjectClonePhase) => void,
  ) {
    const project = await manager.cloneAndAddProject(input, onOutput, onPhase)
    projects.value = [...projects.value, project]
    return project
  }

  async function removeProject(id: string) {
    await manager.removeProject(id)
    projects.value = projects.value.filter((p) => p.id !== id)
    allTags.value = await manager.getAllTags()
  }

  /** 本地更新单个项目并触发响应式 */
  function patchProject(id: string, patch: Partial<GitProject>) {
    const idx = findProjectIndex(projects, id)
    if (idx === -1) return
    projects.value[idx] = { ...projects.value[idx], ...patch }
    projects.value = [...projects.value]
  }

  async function updateProjectMeta(id: string, patch: ProjectMetaPatch) {
    const updated = await manager.updateProjectMeta(id, patch)
    if (updated) {
      const applied: ProjectMetaPatch & { starred?: boolean } = { ...patch }
      delete applied.starred
      patchProject(id, applied)
      if (patch.tags !== undefined) allTags.value = await manager.getAllTags()
    }
    return updated
  }

  /**
   * 切换收藏：界面先显示目标，写盘以这个明确目标值为准。
   * 保存中不接受同一项目的第二次点击（卡片和编辑弹窗共用此状态），避免两次翻转互相覆盖。
   */
  async function toggleStar(id: string) {
    const project = findProject(projects, id)
    if (!project || starSaving.has(id)) return
    const prev = !!project.starred
    const desired = !prev
    patchProject(id, { starred: desired })
    starSaving.set(id, desired)
    starRevisions.set(id, (starRevisions.get(id) ?? 0) + 1)
    try {
      const updated = await manager.setStarred(id, desired)
      if (!updated) {
        // 项目在保存前已被删除：只撤掉待保存标记，不能把已删除的项目塞回列表。
        if (findProject(projects, id)) {
          patchProject(id, { starred: prev })
          showMessage("收藏操作失败: 项目不存在", 3000, "error")
        }
        return
      }
      if (!findProject(projects, id)) return
      if (!!updated.starred !== desired) {
        patchProject(id, { starred: !!updated.starred })
        showMessage("收藏操作失败: 保存后的状态与目标不一致", 3000, "error")
        return
      }
      patchProject(id, { starred: !!updated.starred })
    } catch (e: unknown) {
      patchProject(id, { starred: prev })
      showMessage(`收藏操作失败: ${getErrorMessage(e) || "未知错误"}`, 3000, "error")
    } finally {
      starSaving.delete(id)
      starRevisions.set(id, (starRevisions.get(id) ?? 0) + 1)
    }
  }

  // ── 分类操作 ──
  async function addCategory(name: string, color?: string) {
    const cat = await manager.addCategory(name, color)
    categories.value = [...categories.value, cat]
    return cat
  }

  async function deleteCategory(id: string) {
    await manager.deleteCategory(id)
    categories.value = categories.value.filter((c) => c.id !== id)
    projects.value = projects.value.map((p) =>
      p.categoryId === id ? { ...p, categoryId: UNGROUPED_ID } : p,
    )
  }

  /** 更新分类名称/颜色：就地替换保持列表顺序，避免整表重取 */
  async function updateCategory(id: string, name: string, color: string) {
    await manager.updateCategory(id, { name, color })
    categories.value = categories.value.map((c) =>
      c.id === id ? { ...c, name, color } : c,
    )
  }

  return {
    projects,
    categories,
    allTags,
    starSaving,
    loadProjects,
    addProject,
    addClonedProject,
    removeProject,
    updateProjectMeta,
    toggleStar,
    addCategory,
    deleteCategory,
    updateCategory,
  }
}
