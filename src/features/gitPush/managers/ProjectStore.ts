// 项目/分类/标签的持久化 CRUD 与内存缓存
import type {
  GitProject,
  GitPushStorage,
  GitRemoteInfo,
  ProjectCategory,
  ProjectMetaPatch,
  ProjectPathExtras,
} from "../types/storage"
import type { GitExecutor } from "./GitExecutor"
import { ProjectWriteLock } from "./ProjectWriteLock"
import { PLATFORM_META } from "../types/meta"
import { UNGROUPED_ID } from "../types/storage"
// 直连纯模块而非 "../utils" 桶：桶会转出 utils/fileStatus，其 `../types` 桶从
// "GitPushManager" 拉入运行时 siyuan 包，使 ProjectStore 无法在 Node 单测环境加载
// （ProjectStore.writeGuard.spec.ts 需要真实实例）。与 WorktreeOps/RemoteOps 同一处理口径。
import { isGiteaSiteHost, PLATFORM_FLAG_BY_KEY } from "../utils/platform"
import {
  duplicateProjectMessage,
  findProjectByAnyPath,
  getCurrentDeviceName,
  resolveValidPath,
} from "../utils/project"
import { normalizePathKey } from "../utils/pushProfile"
import { saveStrict } from "../utils/strictSave"

/** 递增计数器（与时间戳组合成唯一 ID，避免同毫秒碰撞） */
let idCounter = 0

export class ProjectStore {
  private storage: GitPushStorage
  private executor: GitExecutor
  /** 项目内存缓存：id → GitProject（避免每次全量反序列化） */
  private projectCache: Map<string, GitProject> = new Map()
  /** 全量项目列表缓存（null 表示未初始化） */
  private projectsCache: GitProject[] | null = null
  /** 归一化路径 → 项目 id 索引（findProjectByPath 用；随项目缓存一起失效，null = 待重建） */
  private pathIndex: Map<string, string> | null = null
  /** 项目写操作串行链（防止并发 mutate 的 lost update：后写覆盖先写） */
  private writeLock = new ProjectWriteLock()

  constructor(
    storage: GitPushStorage,
    executor: GitExecutor,
    /** 当前配置的 Gitea 站点地址；不传时只有默认地址参与主机匹配 */
    private getGiteaSiteUrl: () => Promise<string> = async () => "",
  ) {
    this.storage = storage
    this.executor = executor
  }

  /** 项目写操作串行化：读改写全程（mutateProject → saveProjects）在单一 Promise 链上排队 */
  private serializeWrite<T>(fn: () => Promise<T>): Promise<T> {
    return this.writeLock.runExclusive("projects", fn)
  }

  /**
   * 获取所有已保存的项目（带内存缓存）
   */
  async getProjects(): Promise<GitProject[]> {
    if (this.projectsCache !== null) { return this.projectsCache }
    const projects = await this.storage.projects.loadOrDefault()
    this.projectsCache = projects
    this.projectCache.clear()
    for (const p of projects) { this.projectCache.set(p.id, p) }
    return projects
  }

  /**
   * 按 ID 获取单个项目（优先内存缓存，避免全量反序列化 + 遍历）
   */
  async getProjectById(id: string): Promise<GitProject | undefined> {
    // 先查缓存
    if (this.projectsCache !== null) {
      return this.projectCache.get(id)
    }
    // 缓存未初始化则全量加载
    await this.getProjects()
    return this.projectCache.get(id)
  }

  /**
   * 按本地路径查找项目（git 子进程 cwd → 项目，供推送账号环境解析）。
   * 同时匹配主路径与多设备备选路径；比较键忽略斜杠方向与 Windows 大小写差异。
   *
   * O(1) 查表而非遍历全部项目：本方法在**每条 git 命令**执行前都会被调用一次
   * （`GitPushManager.resolveGitEnv`），60 个项目 × 批量查询时是「命令数 × 60」次路径归一化，
   * 属纯浪费（也容易被性能剖析误认为热点）。索引随项目缓存一起失效重建。
   */
  async findProjectByPath(path: string): Promise<GitProject | undefined> {
    const key = normalizePathKey(path)
    if (!key) return undefined
    await this.getProjects()
    const id = this.ensurePathIndex().get(key)
    // 索引与 projectCache 同一份失效周期；再取一次缓存保证不会返回已删项目的悬空对象
    return id ? this.projectCache.get(id) : undefined
  }

  /**
   * 归一化路径 → 项目 id（首次查询时按需构建）。
   * 同一路径被多个项目引用时**先出现者优先**，与原遍历语义一致（主路径先于 localPaths 注册）。
   */
  private ensurePathIndex(): Map<string, string> {
    if (this.pathIndex) return this.pathIndex
    const index = new Map<string, string>()
    const register = (raw: string | undefined, id: string): void => {
      if (!raw) return
      const key = normalizePathKey(raw)
      if (key && !index.has(key)) index.set(key, id)
    }
    for (const project of this.projectCache.values()) {
      register(project.path, project.id)
      for (const localPath of project.localPaths ?? []) register(localPath, project.id)
    }
    this.pathIndex = index
    return index
  }

  /** 获取项目列表的可写浅克隆副本（写操作基于此，避免污染缓存 + save 失败时缓存不变脏） */
  private async getProjectsForWrite(): Promise<GitProject[]> {
    const projects = await this.getProjects()
    return projects.map((p) => ({ ...p }))
  }

  /**
   * 统一「找项目 → mutate → 决定是否保存」流程，消除各写方法的 find/save/invalidate 重复。
   * mutate 返回是否实际修改（false 表示无需持久化，如 appendTag 去重后无变化）
   */
  private async mutateProject(id: string, mutate: (p: GitProject) => boolean): Promise<{ projects: GitProject[], project: GitProject, changed: boolean } | null> {
    const projects = await this.getProjectsForWrite()
    const project = projects.find((p) => p.id === id)
    if (!project) return null
    const changed = mutate(project)
    return {
      projects,
      project,
      changed,
    }
  }

  /** 持久化并失效缓存（mutateProject 后统一调用） */
  private async saveProjects(projects: GitProject[]): Promise<void> {
    await saveStrict(this.storage.projects, projects, "git-push-projects")
    this.invalidateProjectCache()
  }

  /** 清空全部项目缓存（写操作后调用以保证一致性） */
  invalidateProjectCache(): void {
    this.projectsCache = null
    this.projectCache.clear()
    // 路径索引与 projectCache 同源：漏清会让改名/改路径后的项目查不到或查到旧 id
    this.pathIndex = null
  }

  /**
   * 添加项目映射
   */
  async addProject(name: string, path: string, categoryId = UNGROUPED_ID, tags?: string[], extras?: ProjectPathExtras): Promise<GitProject> {
    return this.serializeWrite(async () => {
      const projects = await this.getProjectsForWrite()
      // 判重必须与写入同处串行区：UI 的预检只能省掉一次网络克隆，不能做最终依据。
      const duplicate = findProjectByAnyPath(projects, [path, ...(extras?.localPaths || [])])
      if (duplicate) throw new Error(duplicateProjectMessage(duplicate))
      idCounter++
      // 主路径无设备标注时自动补当前电脑名（与编辑弹窗新增路径行为对称）
      const pathDevices = { ...(extras?.pathDevices || {}) }
      if (!pathDevices[path]) {
        const device = getCurrentDeviceName()
        if (device) { pathDevices[path] = device }
      }
      const project: GitProject = {
        id: `${Date.now().toString(36)}-${idCounter}`,
        name,
        path,
        categoryId,
        addedAt: Date.now(),
        tags: tags && tags.length > 0 ? tags : undefined,
        archived: false,
        starred: false,
        localPaths: extras?.localPaths?.length ? extras.localPaths : undefined,
        pathDevices: Object.keys(pathDevices).length > 0 ? pathDevices : undefined,
      }
      this.applyRemotesToProject(project, await this.detectRemotes(path))
      projects.push(project)
      await saveStrict(this.storage.projects, projects, "git-push-projects")
      this.invalidateProjectCache()
      if (tags && tags.length > 0) await this.syncGlobalTags()
      return project
    })
  }

  /** 只读预检：新增或克隆前确认路径没有归属于现有项目 */
  async findProjectByPaths(paths: readonly string[]): Promise<GitProject | undefined> {
    return findProjectByAnyPath(await this.getProjects(), paths)
  }

  /**
   * 删除项目映射
   */
  async removeProject(id: string): Promise<void> {
    await this.serializeWrite(async () => {
      const projects = await this.getProjectsForWrite()
      const idx = projects.findIndex((p) => p.id === id)
      if (idx !== -1) {
        projects.splice(idx, 1)
        await saveStrict(this.storage.projects, projects, "git-push-projects")
        this.invalidateProjectCache()
        await this.syncGlobalTags()
      }
    })
  }

  /**
   * 更新项目元信息
   */
  async updateProjectMeta(id: string, patch: ProjectMetaPatch): Promise<GitProject | null> {
    return this.serializeWrite(async () => {
      // patch 中的数组/对象先浅拷贝：避免 Object.assign 后项目与调用方 patch 共享引用，外部改动穿透污染缓存
      const normalized: typeof patch & { starred?: boolean } = { ...patch }
      // 类型已经禁止，但旧调用方或展开对象仍可能把 starred 带进来；通用字段保存不能成为第二条收藏写入口。
      delete normalized.starred
      if (patch.tags) normalized.tags = [...patch.tags]
      if (patch.localPaths) normalized.localPaths = [...patch.localPaths]
      if (patch.pathDevices) normalized.pathDevices = { ...patch.pathDevices }
      const r = await this.mutateProject(id, (project) => {
        Object.assign(project, normalized)
        return true
      })
      if (!r) return null
      await this.saveProjects(r.projects)
      if (patch.tags !== undefined) await this.syncGlobalTags()
      return r.project
    })
  }

  /**
   * 把收藏写成明确的目标值。界面可能持有旧快照，不能再让存储按自己的旧值取反。
   * 目标已一致时不落盘；成功后返回写入锁内确认的项目，失败向上抛且不失效旧缓存。
   */
  async setStarred(id: string, starred: boolean): Promise<GitProject | null> {
    return this.serializeWrite(async () => {
      const r = await this.mutateProject(id, (project) => {
        if (project.starred === starred) return false
        project.starred = starred
        return true
      })
      if (!r) return null
      if (r.changed) await this.saveProjects(r.projects)
      return r.project
    })
  }

  /** 添加标签（去重） */
  async appendTag(id: string, tag: string): Promise<GitProject | null> {
    const t = tag.trim()
    if (!t) return null
    return this.serializeWrite(async () => {
      const r = await this.mutateProject(id, (project) => {
        const tags = project.tags || []
        if (tags.includes(t)) return false
        project.tags = [...tags, t]
        return true
      })
      if (!r) return null
      if (r.changed) {
        await this.saveProjects(r.projects)
        await this.syncGlobalTags()
      }
      return r.project
    })
  }

  /** 移除标签 */
  async removeTag(id: string, tag: string): Promise<GitProject | null> {
    return this.serializeWrite(async () => {
      const r = await this.mutateProject(id, (project) => {
        if (!project.tags) return false
        project.tags = project.tags.filter((t) => t !== tag)
        if (project.tags.length === 0) project.tags = undefined
        return true
      })
      if (!r) return null
      if (r.changed) {
        await this.saveProjects(r.projects)
        await this.syncGlobalTags()
      }
      return r.project
    })
  }

  /** 记录最后活动时间（时间未变则不落盘，见 P2-1 写放大说明） */
  async recordLastActivity(id: string, isoTime: string): Promise<void> {
    await this.serializeWrite(async () => {
      // 每次 loadLog 都会回传最近提交时间，而大多数刷新并不产生新提交。
      // 原实现无条件 saveProjects：全量序列化整份项目 JSON + 失效缓存，
      // 磁盘慢时会直接拖慢「打开卡片详情」这条链。
      const r = await this.mutateProject(id, (project) => {
        if (project.lastActivity === isoTime) return false
        project.lastActivity = isoTime
        return true
      })
      if (!r || !r.changed) return
      await this.saveProjects(r.projects)
    })
  }

  /** 同步全局标签缓存 */
  private async syncGlobalTags(): Promise<void> {
    const projects = await this.getProjects()
    const set = new Set<string>()
    for (const p of projects) {
      if (p.tags) { for (const t of p.tags) { if (t) set.add(t) } }
    }
    await saveStrict(this.storage.tags, [...set].sort(), "git-push-tags")
  }

  /** 读取全局标签缓存 */
  async getAllTags(): Promise<string[]> {
    return this.storage.tags.loadOrDefault()
  }

  /**
   * 重新检测项目远程仓库并更新（path 缺省时按项目持久化路径检测）。
   *
   * `git remote -v` 在**写锁外**执行：一个本地 git 进程不应阻塞其他项目的提交/编辑等写操作
   * （「刷新全部远程」会对 N 个项目各跑一次 `remote -v`，放进锁内就变成 N 次串行阻塞）。
   *
   * 代价是探测期间项目可能被改路径，故落盘前在锁内复核一次：探测结果属于**旧路径**时丢弃
   * （否则会把旧仓库的 remote 名写到新路径项目上，后续 push 报 remote not found）。
   * 调用方显式给了 path 的场景（如「按指定路径刷新」紧接着保存新路径）不做复核 ——
   * 那时 path 就是调用方刚要落盘的值，天然一致。
   */
  async refreshRemotes(id: string, path?: string): Promise<GitProject | null> {
    const current = await this.getProjectById(id)
    if (!current) return null
    const probePath = path || resolveValidPath(current)
    const remotes = await this.detectRemotes(probePath)
    return this.serializeWrite(() => this.applyRemotesLocked(
      id,
      remotes,
      path ? undefined : (project) => resolveValidPath(project) === probePath,
    ))
  }

  /** 将已检测的远程列表写入项目（避免调用方为"按指定路径刷新"重复执行 git remote -v）。
   *  远程映射未变时不落盘：原实现无条件 saveProjects，导致「刷新全部远程」= N 次全量项目 JSON 写。 */
  async applyRemotes(id: string, remotes: GitRemoteInfo[]): Promise<GitProject | null> {
    return this.serializeWrite(() => this.applyRemotesLocked(id, remotes))
  }

  /**
   * 远程映射的落盘实现（调用方必须已持有项目写锁）。
   * @param stillValid 锁内复核：返回 false 时放弃本次写入（探测结果已过期）
   */
  private async applyRemotesLocked(
    id: string,
    remotes: GitRemoteInfo[],
    stillValid?: (project: GitProject) => boolean,
  ): Promise<GitProject | null> {
    const r = await this.mutateProject(id, (project) => {
      if (stillValid && !stillValid(project)) return false
      return this.applyRemotesToProject(project, remotes)
    })
    if (!r) return null
    if (r.changed) await this.saveProjects(r.projects)
    return r.project
  }

  /**
   * 将检测到的远程仓库信息应用到项目对象（仅管理远程名称，不触碰用户手动输入的仓库链接）。
   * @returns 是否真的有字段变化（false 时调用方无需落盘）
   */
  private applyRemotesToProject(project: GitProject, remotes: GitRemoteInfo[]): boolean {
    let changed = false
    // 由 PLATFORM_META 驱动：每个平台取首个检测标志命中的远程名（消除 4 连 if 重复）
    for (const pm of PLATFORM_META) {
      const flagProp = PLATFORM_FLAG_BY_KEY[pm.key]
      const remote = remotes.find((r) => r[flagProp])
      // 未命中即清空该平台的远程名（git 操作依赖它，仓库链接 xxxUrl 由用户手动管理，不受检测覆盖）
      const next = remote?.name
      if (project[pm.remoteProp] !== next) {
        project[pm.remoteProp] = next
        changed = true
      }
    }
    return changed
  }

  /**
   * 检测项目目录下所有 git 远程仓库。
   *
   * 路径失效 / 非仓库时返回空数组（历史契约，供「最佳努力」调用方使用）。
   * 需要区分「没有远程」与「检测失败」的场景（链接一致性校验）请用 detectRemotesStrict。
   */
  async detectRemotes(projectPath: string): Promise<GitRemoteInfo[]> {
    try {
      return await this.detectRemotesStrict(projectPath)
    } catch {
      return []
    }
  }

  /**
   * 与 detectRemotes 相同，但命令失败时抛错。
   *
   * 链接一致性校验必须能区分「该平台没有远程」与「整个仓库读不出来」：
   * 前者是 remoteOnly/linkOnly，后者应显式标记为路径无效/检测失败。
   */
  async detectRemotesStrict(projectPath: string): Promise<GitRemoteInfo[]> {
    const remotes = await this.executor.execGit(projectPath, ["remote", "-v"])
    if (!remotes) return []
    // 读不到设置时仍保留原有识别规则，不能让远程检测整体失败
    const giteaSiteUrl = await this.getGiteaSiteUrl().catch(() => "")

    const result: GitRemoteInfo[] = []
    const lines = remotes.trim().split("\n").filter(Boolean)
    for (const line of lines) {
      const parts = line.trim().split(/\s+/)
      if (parts.length >= 2 && parts[1]) {
        const name = parts[0]
        const url = parts[1]
        if (line.includes("(fetch)")) {
          const lowerUrl = url.toLowerCase()
          const lowerName = name.toLowerCase()
          const isGithub = lowerUrl.includes("github.com") || lowerName === "github"
          const isGitee = lowerUrl.includes("gitee.com") || lowerUrl.includes("gitcode.com") || lowerName === "gitee"
          const isCnb = lowerUrl.includes("cnb.cool") || lowerName === "cnb"
          const isGitea = lowerUrl.includes("gitea.")
            || lowerName === "gitea"
            || isGiteaSiteHost(url, giteaSiteUrl)
          result.push({
            name,
            url,
            isGithub,
            isGitee,
            isCnb,
            isGitea: isGitea && !isGithub && !isGitee && !isCnb,
          })
        }
      }
    }
    return result
  }

  /** 获取所有分类 */
  async getCategories(): Promise<ProjectCategory[]> {
    return this.storage.categories.loadOrDefault()
  }

  async addCategory(name: string, color = "#4a9eff"): Promise<ProjectCategory> {
    // 读-改-写必须整段串行：`getCategories()` 每次都真读盘、拿到的是**独立副本**，
    // 两次并发新增会各自基于同一份旧数组 push 再各存一份，后写覆盖先写 ⇒ 其中一个分类凭空消失。
    // 与 deleteCategory / moveProject / addProject 共用同一把锁（同一个 "projects" 键），
    // 否则「新增的同时删除」还会把已删分类写回来。
    return this.serializeWrite(async () => {
      const cats = await this.getCategories()
      idCounter++
      const cat: ProjectCategory = {
        id: `${Date.now().toString(36)}-${idCounter}`,
        name,
        color,
        order: cats.length,
      }
      cats.push(cat)
      await saveStrict(this.storage.categories, cats, "git-push-categories")
      return cat
    })
  }

  async updateCategory(id: string, data: Partial<Pick<ProjectCategory, "name" | "color">>): Promise<void> {
    // 未分组恒存在且不可改名：无写操作，不必进锁排队
    if (id === UNGROUPED_ID) return
    await this.serializeWrite(async () => {
      const cats = await this.getCategories()
      const idx = cats.findIndex((c) => c.id === id)
      if (idx === -1) return
      // 构造新对象而非原地改字段：数组虽是新读的副本，但元素引用可能与他处视图共享
      const next = { ...cats[idx] }
      if (data.name !== undefined) next.name = data.name
      if (data.color !== undefined) next.color = data.color
      cats[idx] = next
      await saveStrict(this.storage.categories, cats, "git-push-categories")
    })
  }

  async deleteCategory(id: string): Promise<void> {
    if (id === UNGROUPED_ID) return
    await this.serializeWrite(async () => {
      const cats = await this.getCategories()
      const idx = cats.findIndex((c) => c.id === id)
      if (idx === -1) return
      cats.splice(idx, 1)
      await saveStrict(this.storage.categories, cats, "git-push-categories")

      const projs = await this.getProjectsForWrite()
      let changed = false
      for (const p of projs) {
        if (p.categoryId === id) { p.categoryId = UNGROUPED_ID; changed = true }
      }
      if (changed) {
        await saveStrict(this.storage.projects, projs, "git-push-projects")
        this.invalidateProjectCache()
      }
    })
  }

  async moveProject(projectId: string, categoryId: string): Promise<void> {
    // 目标分类不存在时不移动（UNGROUPED_ID 恒有效），维持"项目分类始终指向有效分类或未分组"不变式
    if (categoryId !== UNGROUPED_ID) {
      const cats = await this.getCategories()
      if (!cats.some((c) => c.id === categoryId)) return
    }
    await this.serializeWrite(async () => {
      const projs = await this.getProjectsForWrite()
      const p = projs.find((x) => x.id === projectId)
      if (!p || p.categoryId === categoryId) return
      p.categoryId = categoryId
      await saveStrict(this.storage.projects, projs, "git-push-projects")
      this.invalidateProjectCache()
    })
  }
}
