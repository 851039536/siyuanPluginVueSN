// 仓库清理共享常量单测（阈值档位 / 步骤定义 / 下拉补值 / 按名删除取名字 / 远端新鲜度 / 排行汇总）
import type { BfgRemoteCoverage, RepoBatchScanRow, RepoRemoteRef, RepoRemoteRefState } from "../types/meta"
import { describe, expect, it } from "vitest"
import { REPO_CLEAN_STEPS, REPO_CLEAN_THRESHOLD_MB, batchRowSpace, blobDeleteGlob, blobDeleteGlobs, blobDeleteGlobReason, blobNameMatcher, cleanStepsOf, filterFetchErrorsByRemotes, remoteFreshness, splitGlobList, summarizeBatchRows, thresholdOptionsOf, unreachableObjectStats } from "./repoClean"

describe("仓库清理常量", () => {
  it("阈值档位递增且无重复", () => {
    const values = [...REPO_CLEAN_THRESHOLD_MB]
    expect(values).toEqual([...values].sort((a, b) => a - b))
    expect(new Set(values).size).toBe(values.length)
    expect(values.every((v) => v > 0)).toBe(true)
  })

  it("五步工作流 key 唯一、labelKey 非空、顺序与执行流程一致", () => {
    expect(REPO_CLEAN_STEPS.map((s) => s.key)).toEqual(["backup", "mirror", "bfg", "gc", "sync"])
    expect(new Set(REPO_CLEAN_STEPS.map((s) => s.key)).size).toBe(REPO_CLEAN_STEPS.length)
    expect(REPO_CLEAN_STEPS.every((s) => s.labelKey.startsWith("bfgStep"))).toBe(true)
  })

  it("cleanStepsOf：跳过备份时摘掉 backup 步，序号仍连续", () => {
    // 勾选备份 = 原样五步（UI 序号与执行顺序一致）
    expect(cleanStepsOf(false).map((s) => s.key)).toEqual(["backup", "mirror", "bfg", "gc", "sync"])
    // 取消备份 = 四步，且 step[0] 直接是镜像克隆（步骤条不能留一格「备份」）
    expect(cleanStepsOf(true).map((s) => s.key)).toEqual(["mirror", "bfg", "gc", "sync"])
    expect(cleanStepsOf(true).every((s) => s.labelKey.startsWith("bfgStep"))).toBe(true)
  })

  it("thresholdOptionsOf：档位内原样返回，档位外补进当前值并保持升序", () => {
    expect(thresholdOptionsOf(10)).toEqual([1, 5, 10, 50, 100])
    expect(thresholdOptionsOf(7)).toEqual([1, 5, 7, 10, 50, 100])
    expect(thresholdOptionsOf(0)).toEqual([0, 1, 5, 10, 50, 100])
  })

  it("blobDeleteGlob：取文件名，路径分隔符恒为 /", () => {
    expect(blobDeleteGlob("assets/video/demo.mp4")).toBe("demo.mp4")
    expect(blobDeleteGlob("demo.mp4")).toBe("demo.mp4")
    // 文件名含 { } 或逗号会破坏 BFG 花括号合并语法 → 不可用于批量清理
    expect(blobDeleteGlob("a/b/x{y}.bin")).toBeNull()
    expect(blobDeleteGlob("a/b,c.bin")).toBeNull()
    expect(blobDeleteGlob("")).toBeNull()
  })

  it("blobDeleteGlob：glob 元字符与全角逗号也必须拒绝（否则 BFG 会按通配符误删/漏删）", () => {
    expect(blobDeleteGlob("a/b[x].bin")).toBeNull()
    expect(blobDeleteGlob("a/b*.bin")).toBeNull()
    expect(blobDeleteGlob("a/b?.bin")).toBeNull()
    expect(blobDeleteGlob("a/b\\c.bin")).toBeNull()
    expect(blobDeleteGlob("a/b，c.bin")).toBeNull()
    expect(blobDeleteGlobReason("a/b[x].bin")).toBe("glob-meta")
    expect(blobDeleteGlobReason("a/b，c.bin")).toBe("separator")
    expect(blobDeleteGlobReason("a/demo.bin")).toBeNull()
  })

  it("blobDeleteGlobs：按文件名去重保序，并保留被拒绝的路径", () => {
    const { globs, rejected } = blobDeleteGlobs([
      "x/a.bin",
      "y/a.bin",
      "x/b{1}.bin",
      "x/c.bin",
    ])
    expect(globs).toEqual(["a.bin", "c.bin"])
    expect(rejected).toEqual(["x/b{1}.bin"])
  })
})

/** 构造一条远端引用（sha 内容与判定无关：state 由 Ops 侧算好） */
function ref(remote: string, branch: string, state: RepoRemoteRefState): RepoRemoteRef {
  return { remote, branch, state, localSha: "local", remoteSha: "remote" }
}

/** 构造覆盖度对象（stale 口径与 RepoCleanOps 一致：diverged / remote-only） */
function coverage(refs: RepoRemoteRef[]): BfgRemoteCoverage {
  return {
    currentBranch: "main",
    refs,
    stale: refs.filter((r) => r.state === "diverged" || r.state === "remote-only"),
    tags: [],
  }
}

describe("remoteFreshness（清理前远端新鲜度）", () => {
  it("只收 ahead / diverged；synced、behind、remote-only 不参与判定", () => {
    const c = coverage([
      ref("github", "main", "ahead"),
      ref("github", "dev", "diverged"),
      ref("github", "old", "behind"),
      ref("github", "same", "synced"),
      ref("github", "release", "remote-only"),
    ])
    const { ahead, diverged } = remoteFreshness(c)
    expect(ahead.map((r) => r.branch)).toEqual(["main"])
    expect(diverged.map((r) => r.branch)).toEqual(["dev"])
  })

  it("按本应用会强推的远程过滤：未配置远程的落后不阻断", () => {
    const c = coverage([
      ref("github", "main", "ahead"),
      ref("upstream", "main", "ahead"),
    ])
    const { ahead } = remoteFreshness(c, new Set(["github"]))
    expect(ahead.map((r) => `${r.remote}/${r.branch}`)).toEqual(["github/main"])
  })

  it("空远程集合：没有会被强推的远程，任何落后都不算风险", () => {
    const c = coverage([ref("origin", "main", "ahead")])
    expect(remoteFreshness(c, new Set())).toEqual({ ahead: [], diverged: [] })
  })

  it("覆盖度读取失败（null）：返回空，不据此硬拦", () => {
    expect(remoteFreshness(null, new Set(["github"]))).toEqual({ ahead: [], diverged: [] })
  })
})

describe("filterFetchErrorsByRemotes（收尾失败口径）", () => {
  it("只保留已配置远程与整体失败（remote=-），未配置远程不参与判定", () => {
    const errors = [
      { remote: "github", error: "timeout" },
      { remote: "origin", error: "network down" },
      { remote: "-", error: "path invalid" },
    ]
    expect(filterFetchErrorsByRemotes(errors, new Set(["github"])).map((e) => e.remote))
      .toEqual(["github", "-"])
    // 没配置任何平台远程：只剩整体失败能说明「这次收尾确实没做成」
    expect(filterFetchErrorsByRemotes(errors, new Set()).map((e) => e.remote)).toEqual(["-"])
    // 省略过滤集合 = 原样返回（检查页/提示行仍要能看到全部失败）
    expect(filterFetchErrorsByRemotes(errors)).toEqual(errors)
  })
})

describe("blobNameMatcher（清理后 HEAD 残留复查）", () => {
  it("按名字整串匹配：支持 * 与 ?，其余正则元字符按字面量处理", () => {
    expect(blobNameMatcher("*.log").test("build.log")).toBe(true)
    expect(blobNameMatcher("*.log").test("build.log.bak")).toBe(false)
    expect(blobNameMatcher("id_rsa?").test("id_rsa1")).toBe(true)
    // `.` 是字面量而不是任意字符
    expect(blobNameMatcher("a.b").test("axb")).toBe(false)
    expect(blobNameMatcher("a.b").test("a.b")).toBe(true)
  })

  it("大小写不敏感：复查宁可多报残留，也不把仍在 HEAD 的文件漏报成干净", () => {
    expect(blobNameMatcher("Library").test("library")).toBe(true)
    expect(blobNameMatcher("{a,b}.bin").test("a.bin")).toBe(false)
  })
})

describe("splitGlobList（向导手写规则）", () => {
  it("半角/全角逗号都拆，去空白与重复并保持输入顺序", () => {
    expect(splitGlobList(" id_rsa, *.log，id_rsa ,  ")).toEqual(["id_rsa", "*.log"])
    expect(splitGlobList("")).toEqual([])
    expect(splitGlobList(" , ， ")).toEqual([])
  })
})

/** 构造一条排行行（默认有快筛占用，可按需覆盖） */
function scanRow(overrides: Partial<RepoBatchScanRow> & Pick<RepoBatchScanRow, "projectId">): RepoBatchScanRow {
  return { name: overrides.projectId, path: `/repos/${overrides.projectId}`, status: "ok", ...overrides }
}

const FOOTPRINT_1G = { packSize: 1000, looseSize: 0, gitBytes: 1000, objectCount: 5, scannedAt: "" }

describe("batchRowSpace（排行口径）", () => {
  it("优先快筛总占用，回退详细体检的打包体积，缺数据为 0", () => {
    expect(batchRowSpace({ footprint: FOOTPRINT_1G })).toBe(1000)
    expect(batchRowSpace({
      summary: { packSize: 80, objectCount: 1, oversizedCount: 0, oversizedBytes: 0, topBlobPath: "", topBlobSize: 0, scannedAt: "", thresholdMb: 1 },
    })).toBe(80)
    expect(batchRowSpace({})).toBe(0)
  })
})

describe("summarizeBatchRows（全部项目排行汇总）", () => {
  it("共享对象库只计一次：total 按项目数、gitBytes 按对象库去重", () => {
    const rows = [
      scanRow({ projectId: "a", commonDir: "c:/repo/.git", footprint: FOOTPRINT_1G }),
      scanRow({ projectId: "b", commonDir: "c:/repo/.git", footprint: FOOTPRINT_1G }),
      scanRow({ projectId: "c", commonDir: "c:/other/.git", footprint: { ...FOOTPRINT_1G, gitBytes: 500 } }),
    ]
    expect(summarizeBatchRows(rows)).toEqual({ total: 3, affected: 0, analyzed: 0, gitBytes: 1500 })
  })

  it("旧缓存没有 commonDir：退化为逐项目相加（保持旧行为）", () => {
    const rows = [
      scanRow({ projectId: "a", footprint: FOOTPRINT_1G }),
      scanRow({ projectId: "b", footprint: FOOTPRINT_1G }),
    ]
    expect(summarizeBatchRows(rows).gitBytes).toBe(2000)
  })

  it("只统计有数据的行；超阈值行计入 affected", () => {
    const summary = { packSize: 100, objectCount: 2, oversizedCount: 1, oversizedBytes: 10, topBlobPath: "a", topBlobSize: 10, scannedAt: "", thresholdMb: 1 }
    const rows = [
      scanRow({ projectId: "a", summary }),
      scanRow({ projectId: "b", status: "error" }),
      scanRow({ projectId: "c", summary: { ...summary, oversizedCount: 0, oversizedBytes: 0 } }),
    ]
    expect(summarizeBatchRows(rows)).toEqual({ total: 2, affected: 1, analyzed: 2, gitBytes: 200 })
  })
})

describe("unreachableObjectStats（不可达对象构成）", () => {
  it("差值 = 不可达对象数，占比按对象总数四舍五入", () => {
    expect(unreachableObjectStats({ objectCount: 6426, reachableObjectCount: 801 })).toEqual({ count: 5625, sharePct: 88 })
    expect(unreachableObjectStats({ objectCount: 10, reachableObjectCount: 10 })).toEqual({ count: 0, sharePct: 0 })
  })

  it("alternates 克隆：可达数大于本地对象数时 clamp 为 0，不显示负数", () => {
    expect(unreachableObjectStats({ objectCount: 100, reachableObjectCount: 180 })).toEqual({ count: 0, sharePct: 0 })
  })

  it("未扫描（null）/ 旧结果缺字段 / 空仓库：按 0 处理（UI 据此隐藏说明）", () => {
    expect(unreachableObjectStats(null)).toEqual({ count: 0, sharePct: 0 })
    expect(unreachableObjectStats({ objectCount: 50 })).toEqual({ count: 0, sharePct: 0 })
    expect(unreachableObjectStats({ objectCount: 0, reachableObjectCount: 0 })).toEqual({ count: 0, sharePct: 0 })
  })
})
