// src/features/gitPush/utils/remoteCompare.spec.ts — 「远程差异」对比派生（文件归因 / 提交规模 / 建议）
//
// 覆盖重点（用户反馈的「看不到具体哪里有差异、该怎么改」）：
//   ① 三组文件互斥：双方都改的文件不能同时出现在「仅远程」「仅本地」里；
//   ② 提交风险标记只认「命中双方重叠文件」，取不到规模的提交不能被伪造成 0 文件 0 行；
//   ③ 建议按状态逐分支稳定输出，且文案键真实存在于 zh_CN.json、占位数量够用。
import type { DivergedCommitsInfo } from "../types/storage"
import { describe, expect, it } from "vitest"
import zhCN from "../../../i18n/zh_CN.json"
import {
  attachCommitStats,
  buildRemoteDiffAdvice,
  markContentEquivalence,
  pairDivergedCommits,
  splitDivergedFiles,
} from "./remoteCompare"

const GIT_PUSH_I18N = zhCN.gitPush as Record<string, string>

/** 构造一份「已分叉」的基础差异信息，测试按需覆盖字段 */
function makeInfo(overrides: Partial<DivergedCommitsInfo> = {}): DivergedCommitsInfo {
  return {
    branch: "main",
    remoteName: "origin",
    remoteRef: "origin/main",
    remoteSha: "remote-sha",
    remoteOnly: [],
    localOnly: [],
    remoteTotal: 0,
    localTotal: 0,
    remoteChanges: [],
    localChanges: [],
    overlaps: [],
    ...overrides,
  }
}

/** 模板里的占位序号（{0} {1} …） */
function placeholders(template: string): number {
  const found = [...template.matchAll(/\{(\d+)\}/g)].map((m) => Number(m[1]))
  return found.length ? Math.max(...found) + 1 : 0
}

describe("splitDivergedFiles —— 三组文件归因", () => {
  it("同一文件两侧都改时只进 overlaps，不同文件各归各侧", () => {
    const groups = splitDivergedFiles(
      {
        "a.ts": { add: 3, del: 1, binary: false },
        "shared.ts": { add: 2, del: 2, binary: false },
      },
      {
        "b.ts": { add: 1, del: 0, binary: false },
        "shared.ts": { add: 5, del: 0, binary: false },
      },
    )

    expect(groups.remoteOnly.map((f) => f.path)).toEqual(["a.ts"])
    expect(groups.localOnly.map((f) => f.path)).toEqual(["b.ts"])
    expect(groups.overlaps).toEqual([{
      path: "shared.ts",
      remoteAdd: 2,
      remoteDel: 2,
      localAdd: 5,
      localDel: 0,
      binary: undefined,
    }])
    expect([...groups.overlapPaths]).toEqual(["shared.ts"])
    // 汇总包含重叠文件：远程 2 个文件（a + shared），本地 2 个（b + shared）
    expect(groups.remoteStat).toEqual({ files: 2, add: 5, del: 3 })
    expect(groups.localStat).toEqual({ files: 2, add: 6, del: 0 })
  })

  it("组内按改动行数降序、同分按路径升序（大改动先看到，顺序稳定）", () => {
    const groups = splitDivergedFiles(
      {
        "small.ts": { add: 1, del: 0, binary: false },
        "big.ts": { add: 30, del: 10, binary: false },
        "same-a.ts": { add: 2, del: 1, binary: false },
        "same-b.ts": { add: 2, del: 1, binary: false },
      },
      {},
    )
    expect(groups.remoteOnly.map((f) => f.path)).toEqual(["big.ts", "same-a.ts", "same-b.ts", "small.ts"])
  })

  it("二进制只标记 binary，不把无法按行统计写成有意义的增删", () => {
    const groups = splitDivergedFiles(
      { "logo.png": { add: 0, del: 0, binary: true } },
      { "logo.png": { add: 0, del: 0, binary: true } },
    )
    expect(groups.overlaps[0]).toEqual({
      path: "logo.png",
      remoteAdd: 0,
      remoteDel: 0,
      localAdd: 0,
      localDel: 0,
      binary: true,
    })
    expect(groups.remoteStat).toEqual({ files: 1, add: 0, del: 0 })
  })

  it("两侧都为空时得到空分组与零统计", () => {
    const groups = splitDivergedFiles({}, {})
    expect(groups.remoteOnly).toEqual([])
    expect(groups.localOnly).toEqual([])
    expect(groups.overlaps).toEqual([])
    expect(groups.remoteStat).toEqual({ files: 0, add: 0, del: 0 })
    expect(groups.overlapPaths.size).toBe(0)
  })
})

describe("attachCommitStats —— 提交规模与重叠风险", () => {
  const entries = [
    { hash: "h1", message: "m1", author: "a", relativeDate: "", date: "", isMerge: false },
    { hash: "h2", message: "m2", author: "a", relativeDate: "", date: "", isMerge: false },
    { hash: "h3", message: "m3", author: "a", relativeDate: "", date: "", isMerge: true },
  ]

  it("命中重叠路径才标 risky；取不到规模的提交保持原样（不伪造 0/0）", () => {
    const stats = new Map([
      ["h1", { filePaths: ["shared.ts", "a.ts"], add: 4, del: 2 }],
      ["h2", { filePaths: ["other.ts"], add: 1, del: 0 }],
    ])
    const result = attachCommitStats(entries, stats, new Set(["shared.ts"]))

    expect(result[0]).toMatchObject({ hash: "h1", fileCount: 2, add: 4, del: 2, risky: true })
    expect(result[1]).toMatchObject({ hash: "h2", fileCount: 1, add: 1, del: 0, risky: false })
    // merge 提交没有 numstat：规模字段必须缺席，UI 据此不渲染徽章
    expect(result[2]).not.toHaveProperty("fileCount")
    expect(result[2]).not.toHaveProperty("risky")
  })

  it("没有重叠文件时不标风险（不得把「无数据」当风险）", () => {
    const stats = new Map([["h1", { filePaths: ["a.ts"], add: 1, del: 1 }]])
    expect(attachCommitStats(entries.slice(0, 1), stats, new Set())[0]?.risky).toBe(false)
  })
})

describe("pairDivergedCommits —— 按提交信息配对（hash 会变）", () => {
  /** 造一条最小提交（只用到 hash / message / date，其余字段保持类型完整） */
  function commit(hash: string, message: string, date: string) {
    return { hash, message, author: "a", relativeDate: "", date, isMerge: false }
  }

  it("信息相同、hash 不同也能配对（rebase / cherry-pick 的核心场景）", () => {
    const rows = pairDivergedCommits(
      [commit("remote1", "fix: 登录超时", "2026-01-02T10:00:00+08:00")],
      [commit("local1", "fix: 登录超时", "2026-01-01T10:00:00+08:00")],
    )
    expect(rows).toHaveLength(1)
    expect(rows[0]?.matched).toBe(true)
    expect(rows[0]?.remote?.hash).toBe("remote1")
    expect(rows[0]?.local?.hash).toBe("local1")
  })

  it("标题相同的重复提交一对一消费，多出来的按未匹配处理（不重复占用）", () => {
    const rows = pairDivergedCommits(
      [
        commit("r1", "fix", "2026-01-03T10:00:00+08:00"),
        commit("r2", "fix", "2026-01-02T10:00:00+08:00"),
      ],
      [commit("l1", "fix", "2026-01-01T10:00:00+08:00")],
    )
    expect(rows.filter((row) => row.matched)).toHaveLength(1)
    expect(rows.filter((row) => !row.matched)).toHaveLength(1)
    // 被消费的是本地唯一那条，另一条远程保持单侧
    expect(rows.filter((row) => row.matched)[0]?.local?.hash).toBe("l1")
  })

  it("匹配不上就是单侧差异：matched=false，并按两侧中较新的时间倒序", () => {
    const rows = pairDivergedCommits(
      [commit("r1", "远程独有", "2026-01-02T10:00:00+08:00")],
      [commit("l1", "本地独有", "2026-01-03T10:00:00+08:00")],
    )
    expect(rows.map((row) => row.matched)).toEqual([false, false])
    // 本地提交更新 → 排在前
    expect(rows[0]?.local?.hash).toBe("l1")
    expect(rows[1]?.remote?.hash).toBe("r1")
  })

  it("配对行排在两侧中较新的一侧所在位置", () => {
    const rows = pairDivergedCommits(
      [commit("r1", "same", "2026-01-05T10:00:00+08:00")],
      [
        commit("l1", "same", "2026-01-01T10:00:00+08:00"),
        commit("l2", "other", "2026-01-03T10:00:00+08:00"),
      ],
    )
    // 配对行取较新的远程时间（01-05），排在本地 01-03 的单侧提交之前
    expect(rows[0]?.matched).toBe(true)
    expect(rows[1]?.local?.hash).toBe("l2")
  })

  it("信息两侧都为空时不会互相错配（空标题按原样比较）", () => {
    const rows = pairDivergedCommits(
      [commit("r1", "", "2026-01-02T10:00:00+08:00")],
      [],
    )
    expect(rows[0]?.matched).toBe(false)
    expect(pairDivergedCommits([], [])).toEqual([])
  })
})

describe("markContentEquivalence —— patch-id 三态标注", () => {
  function entry(hash: string) {
    return { hash, message: "m", author: "a", relativeDate: "", date: "", isMerge: false }
  }

  it("比对过的提交落 true/false，未覆盖的保持 undefined（不冒充内容不同）", () => {
    const entries = [entry("eq"), entry("diff"), entry("unknown")]
    const result = markContentEquivalence(entries, new Set(["eq"]), new Set(["eq", "diff"]))
    expect(result[0]?.contentEquivalent).toBe(true)
    expect(result[1]?.contentEquivalent).toBe(false)
    // 关键：没被比对到 → 不能落 false
    expect(result[2]).not.toHaveProperty("contentEquivalent")
  })
})

describe("buildRemoteDiffAdvice —— 按状态给出可执行建议", () => {
  it("整窗错误不出建议（由弹窗错误态承接）", () => {
    expect(buildRemoteDiffAdvice(makeInfo({ error: "项目未找到" }))).toEqual([])
  })

  it("从未推送：建议直接推送建立远程分支", () => {
    const advice = buildRemoteDiffAdvice(makeInfo({ remoteRef: "", localTotal: 3 }))
    expect(advice.map((a) => a.id)).toEqual(["pushFirst"])
    expect(advice[0]?.tone).toBe("info")
  })

  it("两侧 0/0：已同步", () => {
    expect(buildRemoteDiffAdvice(makeInfo()).map((a) => a.id)).toEqual(["synced"])
  })

  it("仅远程领先：拉取快进，并带上提交数", () => {
    const advice = buildRemoteDiffAdvice(makeInfo({ remoteTotal: 2 }))
    expect(advice.map((a) => a.id)).toEqual(["pull"])
    expect(advice[0]?.values).toEqual([2])
  })

  it("仅本地领先：直接推送，并带上提交数", () => {
    const advice = buildRemoteDiffAdvice(makeInfo({ localTotal: 3 }))
    expect(advice.map((a) => a.id)).toEqual(["push"])
    expect(advice[0]?.values).toEqual([3])
  })

  it("已分叉且无共同祖先：危险级建议，不冒充「可干净合并」", () => {
    const advice = buildRemoteDiffAdvice(makeInfo({
      remoteTotal: 1,
      localTotal: 1,
      noCommonBase: true,
    }))
    expect(advice.map((a) => a.id)).toEqual(["noCommonBase"])
    expect(advice[0]?.tone).toBe("danger")
  })

  it("已分叉但文件级对比失败：提示先确认，而不是说没有重叠", () => {
    const advice = buildRemoteDiffAdvice(makeInfo({
      remoteTotal: 1,
      localTotal: 1,
      compareError: "git 命令超时",
    }))
    expect(advice.map((a) => a.id)).toEqual(["mergeUnknown"])
    expect(advice[0]?.values).toEqual(["git 命令超时"])
  })

  it("已分叉且有重叠：warn 级建议带文件数、路径预览与本地提交数", () => {
    const overlaps = ["src/a.ts", "src/b.ts", "src/c.ts", "src/d.ts"].map((path) => ({
      path,
      remoteAdd: 1,
      remoteDel: 1,
      localAdd: 1,
      localDel: 1,
    }))
    const advice = buildRemoteDiffAdvice(makeInfo({
      remoteTotal: 2,
      localTotal: 3,
      mergeBase: "base",
      overlaps,
    }))
    expect(advice.map((a) => a.id)).toEqual(["mergeRisk"])
    expect(advice[0]?.tone).toBe("warn")
    expect(advice[0]?.values[0]).toBe(4)
    // 预览只点名前 3 个，其余用省略号：完整清单在文件面板里
    expect(String(advice[0]?.values[1])).toContain("src/a.ts")
    expect(String(advice[0]?.values[1])).not.toContain("src/d.ts")
    expect(advice[0]?.values[2]).toBe(3)
  })

  it("已分叉且无重叠：ok 级建议，合并后推送本地提交", () => {
    const advice = buildRemoteDiffAdvice(makeInfo({ remoteTotal: 1, localTotal: 4, mergeBase: "base" }))
    expect(advice.map((a) => a.id)).toEqual(["mergeClean"])
    expect(advice[0]?.tone).toBe("ok")
    expect(advice[0]?.values).toEqual([4])
  })

  it("明细被截断时追加「先刷新远程状态」的次级建议", () => {
    const advice = buildRemoteDiffAdvice(makeInfo({
      remoteTotal: 300,
      localTotal: 1,
      remoteTruncated: true,
      mergeBase: "base",
      remoteOnly: Array.from({ length: 100 }, (_, i) => ({
        hash: `h${i}`,
        message: `m${i}`,
        author: "a",
        relativeDate: "",
        date: "",
        isMerge: false,
      })),
    }))
    expect(advice.map((a) => a.id)).toEqual(["mergeClean", "truncated"])
    expect(advice[1]?.values).toEqual([100, 300])
  })
})

describe("建议文案契约 —— 键存在且占位数量够用", () => {
  it("所有可达建议的 title/hint 都能在 zh_CN.gitPush 中找到，且 values 覆盖占位", () => {
    const cases: DivergedCommitsInfo[] = [
      makeInfo({ remoteRef: "", localTotal: 1 }),
      makeInfo(),
      makeInfo({ remoteTotal: 2 }),
      makeInfo({ localTotal: 2 }),
      makeInfo({ remoteTotal: 1, localTotal: 1, noCommonBase: true }),
      makeInfo({ remoteTotal: 1, localTotal: 1, compareError: "x" }),
      makeInfo({
        remoteTotal: 1,
        localTotal: 1,
        mergeBase: "base",
        overlaps: [{ path: "a.ts", remoteAdd: 1, remoteDel: 0, localAdd: 0, localDel: 1 }],
      }),
      makeInfo({ remoteTotal: 1, localTotal: 1, mergeBase: "base" }),
      makeInfo({
        remoteTotal: 300,
        localTotal: 1,
        mergeBase: "base",
        remoteTruncated: true,
        remoteOnly: Array.from({ length: 100 }, (_, i) => ({
          hash: `h${i}`,
          message: "m",
          author: "a",
          relativeDate: "",
          date: "",
          isMerge: false,
        })),
      }),
    ]
    const seen = new Set<string>()
    for (const info of cases) {
      for (const advice of buildRemoteDiffAdvice(info)) {
        seen.add(advice.id)
        const title = GIT_PUSH_I18N[advice.titleKey]
        const hint = GIT_PUSH_I18N[advice.hintKey]
        expect(title, `缺少 title 文案：${advice.titleKey}`).toBeTypeOf("string")
        expect(hint, `缺少 hint 文案：${advice.hintKey}`).toBeTypeOf("string")
        expect(title).not.toBe("")
        expect(hint).not.toBe("")
        expect(placeholders(hint)).toBeLessThanOrEqual(advice.values.length)
      }
    }
    // 九种状态都应被本表覆盖，避免将来新增分支时漏测
    expect(seen.size).toBe(9)
  })
})
