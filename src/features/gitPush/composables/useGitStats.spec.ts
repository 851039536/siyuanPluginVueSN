// src/features/gitPush/composables/useGitStats.spec.ts — 「需同步」判据回归测试
//
// 背景（曾真实发生）：智能视图「需拉取」的命中判据是
//   pushStatuses[id].remotes[*].behind > 0
// 而 behind 只有跑过 loadStatus/checkPushStatus 才有值，且其基准 refs/remotes/*
// 只有 fetch 才会更新。历史实现里 index.vue 的 viewMode watch 只给 needsPush /
// uncommitted 补载数据，漏了 needsPull，导致「刚进面板直接点需拉取」时 pushStatuses
// 为空 → 列表空白。
//
// 现在「需推送 / 需拉取」已合并为「需同步」：一个项目只要 ahead > 0 或 behind > 0
// 就命中，且只出现一次。本测试锁住：
//   A. behind > 0 / ahead > 0 / noUpstream 有本地提交都必须进入 needsSyncProjects；
//   B. behind === 0、无 pushStatus、只有未提交变更的项目不得误入（避免假阳性）；
//   C. diverged（既 ahead 又 behind）只出现一次，两个方向合计都要保留。
import type { GitProject, ProjectCategory, PushStatusInfo, WorkingTreeSummary } from "../types"
import type { Ref } from "vue"
import {
  describe,
  expect,
  it,
} from "vitest"
import { ref } from "vue"
import { useGitStats } from "./useGitStats"

/** 构造最小项目对象 */
function makeProject(id: string, path = `E:/repos/${id}`): GitProject {
  return {
    id,
    name: id,
    path,
    categoryId: "c1",
    addedAt: 0,
  } as GitProject
}

const CATEGORIES: ProjectCategory[] = [{
  id: "c1",
  name: "分类",
  color: "#000",
  order: 0,
}]

/** 构造一条 pushStatus（仅填本测试关心的字段） */
function makePushStatus(branch: string, remotes: PushStatusInfo["remotes"]): PushStatusInfo {
  return {
    branch,
    remotes,
    needsPush: Object.values(remotes).some((r) => r.ahead > 0),
  }
}

/** 构造一条工作区状态（有未提交变更） */
function makeWorkingTree(): WorkingTreeSummary {
  return {
    branch: "main",
    fileCount: 3,
    stagedCount: 1,
    unstagedCount: 2,
    untrackedCount: 0,
    hasChanges: true,
    hasConflicts: false,
  }
}

function setup(opts: {
  projects: GitProject[]
  pushStatuses?: Record<string, PushStatusInfo>
  workingTrees?: Record<string, WorkingTreeSummary>
}): {
  needsSyncProjects: Ref<{ project: GitProject }[]>
  uncommittedProjects: Ref<{ project: GitProject }[]>
  statsView: Ref<{ pushStatusStats: { ahead: number, behind: number, synced: number, noRemote: number } }>
} {
  const projects = ref(opts.projects)
  const categories = ref(CATEGORIES)
  const pushStatuses = ref<Record<string, PushStatusInfo>>(opts.pushStatuses ?? {})
  const workingTrees = ref<Record<string, WorkingTreeSummary>>(opts.workingTrees ?? {})
  const stats = useGitStats(
    {} as never,
    projects,
    categories,
    pushStatuses,
    workingTrees,
  )
  return {
    needsSyncProjects: stats.needsSyncProjects as unknown as Ref<{ project: GitProject }[]>,
    uncommittedProjects: stats.uncommittedProjects as unknown as Ref<{ project: GitProject }[]>,
    statsView: stats.statsView as unknown as Ref<{ pushStatusStats: { ahead: number, behind: number, synced: number, noRemote: number } }>,
  }
}

describe("useGitStats —— 「需同步」判据（原需推送 / 需拉取合并）", () => {
  it("behind > 0 的项目必须进入 needsSyncProjects（否则「需同步」视图永远看不到待拉取）", () => {
    const { needsSyncProjects } = setup({
      projects: [makeProject("p1"), makeProject("p2")],
      pushStatuses: {
        // p1 落后 2 个提交 → 需拉取。注意 remotes 的键是 PLATFORM_META 的平台 key
        // （github/gitee/gitea/cnb），不是 git remote 名（origin/upstream）
        p1: makePushStatus("main", {
          github: { ahead: 0, behind: 2, noUpstream: false, error: "" },
        }),
        // p2 已同步 → 不应出现
        p2: makePushStatus("main", {
          github: { ahead: 0, behind: 0, noUpstream: false, error: "" },
        }),
      },
    })

    expect(needsSyncProjects.value.map((i) => i.project.id)).toEqual(["p1"])
    expect(needsSyncProjects.value[0].project.name).toBe("p1")
  })

  it("多个平台出现 behind 时逐个记录，且合计正确", () => {
    const { needsSyncProjects } = setup({
      projects: [makeProject("p1")],
      pushStatuses: {
        p1: makePushStatus("main", {
          github: { ahead: 0, behind: 3, noUpstream: false, error: "" },
          gitee: { ahead: 0, behind: 1, noUpstream: false, error: "" },
        }),
      },
    })

    const item = needsSyncProjects.value[0] as unknown as {
      behindByRemote: { key: string, behind: number }[]
      totalBehind: number
    }
    expect(item.behindByRemote).toHaveLength(2)
    expect(item.totalBehind).toBe(4)
  })

  it("ahead > 0 / noUpstream 且有本地提交必须进入；空仓库与已同步不得误入", () => {
    const { needsSyncProjects } = setup({
      projects: [makeProject("p1"), makeProject("p2"), makeProject("p3")],
      pushStatuses: {
        // 远程分支尚未建立，但有本地提交 → 需推送
        p1: makePushStatus("main", {
          github: { ahead: 3, behind: 0, noUpstream: true },
        }),
        // 空仓库：ahead=0，没有任何可推送内容 → 不应出现在待同步列表
        p2: makePushStatus("main", {
          github: { ahead: 0, behind: 0, noUpstream: true },
        }),
        // 已同步 → 不应出现
        p3: makePushStatus("main", {
          github: { ahead: 0, behind: 0, noUpstream: false },
        }),
      },
    })

    expect(needsSyncProjects.value.map((i) => i.project.id)).toEqual(["p1"])
  })

  it("同一项目既 ahead 又 behind（diverged）只出现一次，两个方向合计都保留", () => {
    const { needsSyncProjects } = setup({
      projects: [makeProject("p1")],
      pushStatuses: {
        p1: makePushStatus("main", {
          github: { ahead: 2, behind: 3, noUpstream: false, error: "" },
        }),
      },
    })

    expect(needsSyncProjects.value).toHaveLength(1)
    const item = needsSyncProjects.value[0] as unknown as {
      totalAhead: number
      totalBehind: number
      aheadByRemote: { key: string, ahead: number }[]
      behindByRemote: { key: string, behind: number }[]
    }
    expect(item.aheadByRemote).toEqual([{ key: "github", ahead: 2 }])
    expect(item.behindByRemote).toEqual([{ key: "github", behind: 3 }])
    expect(item.totalAhead).toBe(2)
    expect(item.totalBehind).toBe(3)
  })

  it("没有 pushStatus（尚未加载/fetch 过）时不得误报需同步", () => {
    const { needsSyncProjects } = setup({
      projects: [makeProject("p1")],
      pushStatuses: {},
    })

    // 这正是「刚进面板直接点需拉取」的历史现象：数据未加载 → 集合为空 → 列表空白。
    // index.vue 已通过 watch(viewMode) 的 ensureNeedsSyncData 保证进入前会补载 + fetch；
    // 此处只断言判据本身不产生假阳性。
    expect(needsSyncProjects.value).toEqual([])
  })

  it("只有未提交变更的项目不得进入「需同步」", () => {
    const { needsSyncProjects, uncommittedProjects } = setup({
      projects: [makeProject("p1")],
      pushStatuses: {},
      workingTrees: { p1: makeWorkingTree() },
    })

    // 未提交变更归属「有变更」视图，不能因 pendingMap 合并条目就串进「需同步」
    expect(uncommittedProjects.value.map((i) => i.project.id)).toEqual(["p1"])
    expect(needsSyncProjects.value).toEqual([])
  })
})

describe("useGitStats —— 推送状态统计口径", () => {
  it("detached（remotes 为空）不算无远程；error 不计入已同步", () => {
    const withRemote = (id: string): GitProject => ({ ...makeProject(id), githubRemote: "github" } as GitProject)
    const { statsView } = setup({
      projects: [withRemote("p1"), withRemote("p2"), withRemote("p3"), makeProject("p4")],
      pushStatuses: {
        // p1 detached：有远程但 checkPushStatus 返回空 remotes
        p1: makePushStatus("", {}),
        // p2 状态检查失败：ahead/behind 都是 0，但不可判定为已同步
        p2: makePushStatus("main", {
          github: { ahead: 0, behind: 0, noUpstream: false, error: "boom" },
        }),
        // p3 真正已同步
        p3: makePushStatus("main", {
          github: { ahead: 0, behind: 0, noUpstream: false },
        }),
        // p4 未配置任何远程
      },
    })

    expect(statsView.value.pushStatusStats).toEqual({
      ahead: 0,
      behind: 0,
      synced: 1,
      noRemote: 1,
    })
  })
})
