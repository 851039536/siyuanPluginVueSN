// Git 项目统计信息获取 — 单次遍历统一计算所有统计指标
import type { Ref } from "vue"
import { computed, ref } from "vue"
// ⚠️ 直连纯模块（storage/meta）而非 "../types" 桶：桶首行 `export { GitPushManager } from "../GitPushManager"`
// 是**值**导出，Vite/Rollup 转译期即需解析整条模块图 ⇒ 拉进运行时 "siyuan" 依赖 ⇒ 本模块无法在
// Node 单测环境加载（useGitStats.spec.ts 会直接报 siyuan 包导出错误）。与 useProjectQueryScheduler /
// useGitProbe 的既有做法一致。storage.ts / meta.ts 均无运行时依赖。
import type {
  PendingProjectItem,
  PlatformStatusItem,
  RemoteAheadCount,
  RemoteBehindCount,
  StatsView,
  UncommittedItem,
} from "../types/meta"
import { PLATFORM_META } from "../types/meta"
import type { GitPushManager } from "../GitPushManager"
import type {
  GitProject,
  ProjectCategory,
  PushStatusInfo,
  WorkingTreeSummary,
} from "../types/storage"
import { DEFAULT_LOCAL_TIMEOUT, DEFAULT_NETWORK_TIMEOUT, UNGROUPED_ID } from "../types/storage"
// 直连 utils/platform（纯函数模块）而非 "../utils" 桶，理由同上
import { classifyRemoteSync, getProjectRemoteNames, hasUnpushedCommits } from "../utils/platform"

export function useGitStats(
  manager: GitPushManager,
  projects: Ref<GitProject[]>,
  categories: Ref<ProjectCategory[]>,
  pushStatuses: Ref<Record<string, PushStatusInfo>>,
  workingTrees: Ref<Record<string, WorkingTreeSummary>>,
) {
  const gitConcurrency = ref(3)
  /** 网络命令超时（秒，默认 240s，设置面板展示与修改） */
  const networkTimeout = ref(DEFAULT_NETWORK_TIMEOUT)
  /** 本地命令超时（秒，默认 60s，设置面板展示与修改） */
  const localTimeout = ref(DEFAULT_LOCAL_TIMEOUT)

  function loadGitConcurrency() {
    gitConcurrency.value = manager.getGitConcurrency()
  }

  async function setGitConcurrency(n: number) {
    await manager.setGitConcurrency(n)
    // 回读 manager 钳位后的实际值，避免 UI 显示与持久化值不一致
    gitConcurrency.value = manager.getGitConcurrency()
  }

  function loadNetworkTimeout() {
    networkTimeout.value = manager.getNetworkTimeout()
  }

  async function setNetworkTimeout(n: number) {
    await manager.setNetworkTimeout(n)
    // 回读 manager 钳位后的实际值，避免 UI 显示与持久化值不一致
    networkTimeout.value = manager.getNetworkTimeout()
  }

  function loadLocalTimeout() {
    localTimeout.value = manager.getLocalTimeout()
  }

  async function setLocalTimeout(n: number) {
    await manager.setLocalTimeout(n)
    // 回读 manager 钳位后的实际值，避免 UI 显示与持久化值不一致
    localTimeout.value = manager.getLocalTimeout()
  }

  /**
   * 单次遍历计算所有统计指标，避免多个 computed 各自遍历 projects 数组。
   * 派生 computed 仅从该对象取出对应字段，零额外遍历开销。
   *
   * 「待处理项目」的三路来源（待推送 / 待拉取 / 未提交）本就在同一个循环内逐项目判定，
   * 故在此用同一张 pendingMap 直接累积合并条目 —— 原实现先用三个数组分别收集、
   * 再在 pendingProjects computed 里二次遍历合并（3 次多余遍历 + Map 重建）。
   *
   * 列表视图的「需同步」不再单独累积数组：它只是 pendingMap 中「有远程差异」的子集，
   * 由下游 computed 过滤得到。既省掉一份数组与一次排序，也避免同一份 ahead/behind
   * 在两个集合里各存一遍。
   */
  const projectStats = computed(() => {
    const groupedMap = new Map<string, { category: ProjectCategory; projects: GitProject[] }>()
    for (const cat of categories.value) {
      groupedMap.set(cat.id, { category: cat, projects: [] })
    }

    let github = 0
    let gitee = 0
    let gitea = 0
    let cnb = 0
    let multipleRemote = 0
    let ahead = 0
    let behind = 0
    let synced = 0
    let noRemote = 0
    const pendingMap = new Map<string, PendingProjectItem>()
    const uncommitted: UncommittedItem[] = []
    const platformMissing: PlatformStatusItem[] = []
    const starred: GitProject[] = []
    let archivedCount = 0

    /** 取或创建合并条目（三种待处理来源共用，随主循环一次性累积） */
    const pendingEntry = (p: GitProject): PendingProjectItem => {
      let item = pendingMap.get(p.id)
      if (!item) {
        item = {
          project: p,
          aheadByRemote: [],
          totalAhead: 0,
          behindByRemote: [],
          totalBehind: 0,
          staged: 0,
          unstaged: 0,
          untracked: 0,
        }
        pendingMap.set(p.id, item)
      }
      return item
    }

    for (const p of projects.value) {
      // ── 分组 ──
      const group = groupedMap.get(p.categoryId)
      if (group) {
        group.projects.push(p)
      } else {
        groupedMap.get(UNGROUPED_ID)?.projects.push(p)
      }

      // ── 远程覆盖率（基于实际 git remote 配置，非手动输入的仓库链接）──
      // 由 PLATFORM_META 驱动，避免四个平台写死四次的重复；getProjectRemoteNames 是既有单一真源
      const remoteNames = getProjectRemoteNames(p)
      const remoteCount = remoteNames.length
      for (const { key } of remoteNames) {
        if (key === "github") github++
        else if (key === "gitee") gitee++
        else if (key === "gitea") gitea++
        else cnb++
      }
      if (remoteCount >= 2) multipleRemote++

      // ── Push 状态统计 ──
      // 判据基于「是否配置了远程」而非 status.remotes：detached HEAD 时 checkPushStatus
      // 返回空 remotes，若据此判 noRemote 会把有远程的项目误报成无远程。
      const status = pushStatuses.value[p.id]
      if (remoteCount === 0) {
        noRemote++
      } else if (status && Object.keys(status.remotes).length > 0) {
        const vals = Object.values(status.remotes)
        const kinds = vals.map(classifyRemoteSync)
        // 四态分布条必须互斥（分段占比才有意义）：优先级 推送 > 拉取 > 已同步。
        // 因此 diverged 项目只计入 ahead，behind 图例会低估「需要拉取」的项目数；
        // 该规则通过 HealthOverview 图例 tooltip（healthPriorityHint）向用户说明。
        if (kinds.some((k) => k === "ahead" || k === "diverged")) ahead++
        else if (kinds.some((k) => k === "behind")) behind++
        // 全部 0/0 但存在检查失败：无法确认已同步，故不计入 synced
        else if (!kinds.includes("error")) synced++
        // 有错误且无已知差异：三桶都不计（保留「未知」语义，避免虚假「已同步」）
      }
      // 有远程但状态尚未加载 / detached（remotes 为空）：同样不计入四桶，避免误判

      // ── 待推送 / 待拉取项目（同时累积合并条目）──
      if (status) {
        const aheadByRemote: RemoteAheadCount[] = []
        const behindByRemote: RemoteBehindCount[] = []
        for (const pm of PLATFORM_META) {
          const rs = status.remotes[pm.key]
          if (rs && hasUnpushedCommits(rs)) aheadByRemote.push({ key: pm.key, ahead: rs.ahead })
          if (rs && rs.behind > 0) behindByRemote.push({ key: pm.key, behind: rs.behind })
        }
        if (aheadByRemote.length > 0) {
          // 跨远程求和：列语义是「各远程待补提交合计」，镜像到多个远程时同一批提交会重复计入。
          // 逐远程明细在 tooltip 中保留；若未来改为「唯一提交数」，需同步调整列名与排序口径。
          const totalAhead = aheadByRemote.reduce((s, r) => s + r.ahead, 0)
          Object.assign(pendingEntry(p), { aheadByRemote, totalAhead })
        }
        if (behindByRemote.length > 0) {
          const totalBehind = behindByRemote.reduce((s, r) => s + r.behind, 0)
          Object.assign(pendingEntry(p), { behindByRemote, totalBehind })
        }
      }

      // ── 未提交变更（同时累积合并条目）──
      const wt = workingTrees.value[p.id]
      if (wt?.hasChanges) {
        const changeCounts = {
          staged: wt.stagedCount,
          unstaged: wt.unstagedCount,
          untracked: wt.untrackedCount,
        }
        uncommitted.push({ project: p, ...changeCounts })
        Object.assign(pendingEntry(p), changeCounts)
      }

      // ── 平台缺失（基于实际 git remote 配置）──
      const configured = new Set(remoteNames.map((r) => r.key))
      const hasGithub = configured.has("github")
      const hasGitee = configured.has("gitee")
      const hasGitea = configured.has("gitea")
      const hasCnb = configured.has("cnb")
      const missCount = PLATFORM_META.length - configured.size
      if (missCount > 0) {
        platformMissing.push({ project: p, github: hasGithub, gitee: hasGitee, gitea: hasGitea, cnb: hasCnb, missingCount: missCount })
      }

      // ── 收藏 / 归档 ──
      if (p.starred) starred.push(p)
      if (p.archived) archivedCount++
    }

    // 分组排序
    const grouped = [...groupedMap.values()]
      .filter((g) => g.projects.length > 0)
      .sort((a, b) => a.category.order - b.category.order)

    // 待处理项目排序：totalAhead 降序 → totalBehind 降序 → 变更总数降序
    const pendingAll = [...pendingMap.values()]
    // 「需同步」= 有远程差异的子集。这里**不排序**：列表视图的 pickByIds + sortProjects
    // 会统一按「收藏优先 → 名称」重排，生产集合里排一次只会被丢弃（原 needsPush.sort 即是）。
    // 必须先用 pendingAll 过滤再原地排序 pending：两者共享元素引用，但 needsSync 数组本身不受影响。
    const needsSync = pendingAll.filter((i) => i.totalAhead > 0 || i.totalBehind > 0)
    const pending = pendingAll.sort((a, b) => {
      if (a.totalAhead !== b.totalAhead) return b.totalAhead - a.totalAhead
      if (a.totalBehind !== b.totalBehind) return b.totalBehind - a.totalBehind
      const aTotal = a.staged + a.unstaged + a.untracked
      const bTotal = b.staged + b.unstaged + b.untracked
      return bTotal - aTotal
    })

    return {
      grouped,
      count: projects.value.length,
      remoteCoverage: { github, gitee, gitea, cnb, multiple: multipleRemote },
      pushStatusStats: { ahead, behind, synced, noRemote },
      needsSync,
      uncommitted,
      pending,
      platformMissing: platformMissing.sort((a, b) => b.missingCount - a.missingCount),
      starred,
      archivedCount,
    }
  })

  /** 按分类分组后的项目列表 */
  const groupedProjects = computed(() => projectStats.value.grouped)
  const projectCount = computed(() => projectStats.value.count)
  /** 需同步项目：有推送或拉取任一方向差异（列表视图按 sortProjects 重排，此处顺序非契约） */
  const needsSyncProjects = computed(() => projectStats.value.needsSync)
  const uncommittedProjects = computed(() => projectStats.value.uncommitted)
  const starredProjects = computed(() => projectStats.value.starred)

  /** 待处理项目：需要推送 + 需要拉取 + 有未提交变更 的合并视图（已在 projectStats 主循环内合并排序） */
  const pendingProjects = computed<PendingProjectItem[]>(() => projectStats.value.pending)

  /** 统计面板聚合视图（StatsPanel 唯一数据 prop，新增统计维度只需改这里 + 类型 + 面板三处） */
  const statsView = computed<StatsView>(() => ({
    projectCount: projectStats.value.count,
    remoteCoverage: projectStats.value.remoteCoverage,
    pushStatusStats: projectStats.value.pushStatusStats,
    pendingProjects: pendingProjects.value,
    uncommittedCount: projectStats.value.uncommitted.length,
    starredCount: projectStats.value.starred.length,
    archivedCount: projectStats.value.archivedCount,
    platformStatusProjects: projectStats.value.platformMissing,
  }))

  return {
    gitConcurrency,
    loadGitConcurrency,
    setGitConcurrency,
    networkTimeout,
    loadNetworkTimeout,
    setNetworkTimeout,
    localTimeout,
    loadLocalTimeout,
    setLocalTimeout,
    groupedProjects,
    projectCount,
    needsSyncProjects,
    uncommittedProjects,
    starredProjects,
    statsView,
  }
}
