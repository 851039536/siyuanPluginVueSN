/**
 * 速记功能 — 项目跟进 composable
 * 承载项目条目的响应式列表与 CRUD、关联待办进度计算（已完成数/总数）、卡住项目筛选
 */
import type { Ref } from "vue"
import type {
  AppData,
  ProjectItem,
  ProjectProgress,
  ProjectSubmitPayload,
  ProjectUpdatePatch,
  QuickNoteI18n,
  TodoItem,
} from "../types"
import type { QuickNoteStorage } from "../types/storage"
import {
  computed,
  ref,
} from "vue"
import { runLoggedOperation } from "@/utils/operationLog"
import {
  createPersistGuard,
  generateId,
} from "../utils"

/** useProjects 返回结构（供子组件 props 类型引用） */
export type ProjectsApi = ReturnType<typeof useProjects>

export function useProjects(
  storage: QuickNoteStorage,
  todosRef: Ref<TodoItem[]>,
  i18n: QuickNoteI18n,
) {
  const projects: Ref<ProjectItem[]> = ref([])

  /** 写盘失败统一提示（视图层无需 await，写盘顺序由存储层串行锁保证） */
  const runPersist = createPersistGuard(i18n)

  /**
   * 持久化当前项目列表（QuickNoteStorage 串行锁与待办/灵感共享，避免并发覆盖丢更新）
   * todos 参数用于跨槽写入：删除项目时需同时落盘待办的 projectId 置空，缺省仅写 projects
   */
  const persist = (todos?: TodoItem[]) => storage.mutate((data) => {
    const payload: AppData = {
      ...data,
      projects: projects.value,
    }
    if (todos !== undefined) {
      payload.todos = todos
    }
    return payload
  })

  /** 记录一次项目写盘结果：失败仍由原 runPersist 守卫提示 */
  const persistLogged = (
    action: "quickNote.project.add" | "quickNote.project.update",
    title: string,
  ) =>
    runLoggedOperation({
      module: "quickNote",
      action,
      title,
    }, () => persist(), {
      classifyError: () => ({ error: i18n.saveFailed }),
    })

  /**
   * 加载项目列表
   * @param snapshot 面板挂载时统一读取的数据快照；缺省时自行读取（兼容独立调用）
   */
  const load = async (snapshot?: AppData) => {
    const data = snapshot ?? await storage.loadAll()
    projects.value = data.projects
  }

  /** 新增项目 */
  const add = (partial: Omit<ProjectSubmitPayload, "id">): void => {
    const name = partial.name.trim()
    if (!name) return
    const ts = Date.now()
    const item: ProjectItem = {
      ...partial,
      name,
      currentStep: partial.currentStep.trim(),
      nextStep: partial.nextStep.trim(),
      blockers: partial.blockers.trim(),
      id: generateId(),
      createdAt: ts,
      updatedAt: ts,
    }
    projects.value = [item, ...projects.value]
    runPersist(() => persistLogged("quickNote.project.add", i18n.logProjectAdd))
  }

  /** 更新项目（文本字段与新增模式一致做 trim） */
  const update = (id: string, patch: ProjectUpdatePatch): void => {
    const project = projects.value.find((p) => p.id === id)
    if (!project) return
    const {
      name,
      currentStep,
      nextStep,
      blockers,
      ...rest
    } = patch
    const normalized = {
      ...rest,
      ...(name !== undefined ? { name: name.trim() } : {}),
      ...(currentStep !== undefined ? { currentStep: currentStep.trim() } : {}),
      ...(nextStep !== undefined ? { nextStep: nextStep.trim() } : {}),
      ...(blockers !== undefined ? { blockers: blockers.trim() } : {}),
    }
    Object.assign(project, normalized, { updatedAt: Date.now() })
    runPersist(() => persistLogged("quickNote.project.update", i18n.logProjectUpdate))
  }

  /** 删除项目（同时解除该项目下待办的 projectId 关联，避免悬空引用） */
  const remove = (id: string): void => {
    projects.value = projects.value.filter((p) => p.id !== id)
    // 解除关联：待办仍保留但 projectId 置空（同步更新内存 ref 与存储）
    todosRef.value = todosRef.value.map((t) =>
      t.projectId === id
        ? {
            ...t,
            projectId: null,
            updatedAt: Date.now(),
          }
        : t,
    )
    // 跨槽持久化：projects 与待办两个槽位同时落盘，与 add/update 共用同一把串行锁
    runPersist(() => persist(todosRef.value))
  }

  /**
   * 按 projectId 分组的待办索引（单次遍历构建，供 todosOf / progressOf 共用）
   * v-for 中逐个 filter 全量待办会退化为 O(项目数 × 待办数)，且每次渲染产生新数组引用，
   * 导致 ProjectItem 的 linkedTodos prop 无法命中缓存 —— 故预处理为 Map 一次算好
   */
  const todosByProject = computed(() => {
    const map = new Map<string, TodoItem[]>()
    for (const t of todosRef.value) {
      if (!t.projectId) continue
      const bucket = map.get(t.projectId)
      if (bucket) {
        bucket.push(t)
      } else {
        map.set(t.projectId, [t])
      }
    }
    return map
  })

  /** 某项目关联的待办列表 */
  const todosOf = (projectId: string): TodoItem[] => todosByProject.value.get(projectId) ?? []

  /** 某项目关联待办的完成进度（已完成数 / 总数），复用同一份分组结果 */
  const progressOf = (projectId: string): ProjectProgress => {
    const list = todosOf(projectId)
    let done = 0
    for (const t of list) {
      if (t.done) done++
    }
    return {
      done,
      total: list.length,
    }
  }

  /** 卡住的项目（顶部「今天要处理的」聚焦区用） */
  const blockedProjects = computed(() => projects.value.filter((p) => p.status === "blocked"))

  /** 可见项目列表（全部显示）：未完成在前、已完成排后，组内按更新时间倒序 */
  const visibleProjects = computed(() =>
    [...projects.value].sort((a, b) => {
      if ((a.status === "completed") !== (b.status === "completed")) {
        return a.status === "completed" ? 1 : -1
      }
      return b.updatedAt - a.updatedAt
    }),
  )

  return {
    projects,
    blockedProjects,
    visibleProjects,
    load,
    add,
    update,
    remove,
    todosOf,
    progressOf,
  }
}
