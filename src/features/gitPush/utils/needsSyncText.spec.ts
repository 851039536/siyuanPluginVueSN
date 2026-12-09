// needsSyncText 单测：锁住 phase → 文案键与占位参数
//
// 这份用例的价值不在覆盖率，而在「逐字比对」：P2-1 的验收要求是重构后用户可见文案
// 一字不变，所以这里用固定 i18n 桩（与 zh_CN.json 的真实文案同形）断言完整输出，
// 而不是只断言「非空」。
import type { NeedsSyncProgressView } from "../types/syncProgress"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { createNeedsSyncProgress } from "../types/syncProgress"
import { formatNeedsSyncText, NEEDS_SYNC_TEXT_KEYS } from "./needsSyncText"

/** 与 zh_CN.json 同形的固定文案桩：占位顺序即真实文案的占位顺序 */
const I18N: Record<string, string> = {
  gitOpsPausedTip: "已暂停 Git 操作",
  needsSyncProgressPreparing: "正在准备检查…",
  needsSyncLocalProgress: "正在读取本地状态 {0}/{1}",
  needsSyncRemoteProgress: "正在检查远程 {0}/{1}",
  needsSyncProgressCanceled: "已取消检查，剩余 {0} 个项目未检查",
  needsSyncProgressBudget: "已达本轮时间上限，跳过 {0} 个项目",
  needsSyncProgressDone: "检查完成：{0}/{1}，用时 {2} 秒",
  needsSyncPartialFailed: "暂无需同步的项目，但有 {0} 个项目的远程检查失败",
  needsSyncEmpty: "所有项目均已是最新，暂无需要同步的项目",
  needsSyncNotFetched: "尚未完成一轮远程检查",
}

function makeProgress(patch: Partial<NeedsSyncProgressView> = {}): NeedsSyncProgressView {
  return { ...createNeedsSyncProgress(), ...patch }
}

describe("formatNeedsSyncText —— 进度条（progress）", () => {
  it("preparing 直接用固定文案", () => {
    expect(formatNeedsSyncText({ progress: makeProgress({ phase: "preparing" }), i18n: I18N, mode: "progress" }))
      .toBe("正在准备检查…")
  })

  it("local 用 local 的 done/total 填 {0}/{1}", () => {
    expect(formatNeedsSyncText({
      progress: makeProgress({ phase: "local", local: { done: 3, total: 10 } }),
      i18n: I18N,
      mode: "progress",
    })).toBe("正在读取本地状态 3/10")
  })

  it("remote 用 remote 的 done/total 填 {0}/{1}", () => {
    expect(formatNeedsSyncText({
      progress: makeProgress({ phase: "remote", remote: { done: 4, total: 9, failed: 0, skipped: 0 } }),
      i18n: I18N,
      mode: "progress",
    })).toBe("正在检查远程 4/9")
  })

  it("canceled：远程已启动时用 remote 剩余数", () => {
    expect(formatNeedsSyncText({
      progress: makeProgress({
        phase: "canceled",
        local: { done: 5, total: 5 },
        remote: { done: 2, total: 5, failed: 0, skipped: 0 },
      }),
      i18n: I18N,
      mode: "progress",
    })).toBe("已取消检查，剩余 3 个项目未检查")
  })

  it("canceled：本地阶段取消时回退用 local 剩余数（不能谎报 0）", () => {
    expect(formatNeedsSyncText({
      progress: makeProgress({
        phase: "canceled",
        local: { done: 2, total: 7 },
        remote: { done: 0, total: 0, failed: 0, skipped: 0 },
      }),
      i18n: I18N,
      mode: "progress",
    })).toBe("已取消检查，剩余 5 个项目未检查")
  })

  it("canceled：计数越界（done > total）时钳到 0", () => {
    expect(formatNeedsSyncText({
      progress: makeProgress({
        phase: "canceled",
        remote: { done: 5, total: 3, failed: 0, skipped: 0 },
      }),
      i18n: I18N,
      mode: "progress",
    })).toBe("已取消检查，剩余 0 个项目未检查")
  })

  it("done：预算超时优先报跳过数", () => {
    expect(formatNeedsSyncText({
      progress: makeProgress({
        phase: "done",
        budgetExceeded: true,
        remote: { done: 3, total: 8, failed: 0, skipped: 5 },
      }),
      i18n: I18N,
      mode: "progress",
    })).toBe("已达本轮时间上限，跳过 5 个项目")
  })

  it("done：正常完成带 done/total/用时（秒，四舍五入）", () => {
    expect(formatNeedsSyncText({
      progress: makeProgress({
        phase: "done",
        elapsedMs: 12_600,
        remote: { done: 8, total: 8, failed: 0, skipped: 0 },
      }),
      i18n: I18N,
      mode: "progress",
    })).toBe("检查完成：8/8，用时 13 秒")
  })

  it("done：有失败也不改文案（进度条只报计数，失败在 failedText 里）", () => {
    expect(formatNeedsSyncText({
      progress: makeProgress({
        phase: "done",
        remote: { done: 8, total: 8, failed: 2, skipped: 0 },
      }),
      i18n: I18N,
      mode: "progress",
    })).toBe("检查完成：8/8，用时 0 秒")
  })

  it("idle：进度条不显示文案（空串）", () => {
    expect(formatNeedsSyncText({ progress: makeProgress(), i18n: I18N, mode: "progress" })).toBe("")
  })
})

describe("formatNeedsSyncText —— 空态（empty）", () => {
  it("暂停中优先给暂停文案，不显示「正在检查…」", () => {
    expect(formatNeedsSyncText({
      progress: makeProgress({ phase: "remote", remote: { done: 1, total: 4, failed: 0, skipped: 0 } }),
      i18n: I18N,
      mode: "empty",
      paused: true,
    })).toBe("已暂停 Git 操作")
  })

  it("preparing / local / remote 与进度条同文案", () => {
    expect(formatNeedsSyncText({
      progress: makeProgress({ phase: "preparing" }),
      i18n: I18N,
      mode: "empty",
    })).toBe("正在准备检查…")
    expect(formatNeedsSyncText({
      progress: makeProgress({ phase: "local", local: { done: 1, total: 4 } }),
      i18n: I18N,
      mode: "empty",
    })).toBe("正在读取本地状态 1/4")
    expect(formatNeedsSyncText({
      progress: makeProgress({ phase: "remote", remote: { done: 1, total: 4, failed: 0, skipped: 0 } }),
      i18n: I18N,
      mode: "empty",
    })).toBe("正在检查远程 1/4")
  })

  it("done：预算超时优先于部分失败", () => {
    expect(formatNeedsSyncText({
      progress: makeProgress({
        phase: "done",
        budgetExceeded: true,
        remote: { done: 2, total: 6, failed: 3, skipped: 4 },
      }),
      i18n: I18N,
      mode: "empty",
    })).toBe("已达本轮时间上限，跳过 4 个项目")
  })

  it("done：有失败时报部分失败（不能谎报「已是最新」）", () => {
    expect(formatNeedsSyncText({
      progress: makeProgress({ phase: "done", remote: { done: 6, total: 6, failed: 2, skipped: 0 } }),
      i18n: I18N,
      mode: "empty",
    })).toBe("暂无需同步的项目，但有 2 个项目的远程检查失败")
  })

  it("done：正常完成报「已是最新」", () => {
    expect(formatNeedsSyncText({
      progress: makeProgress({ phase: "done", remote: { done: 0, total: 0, failed: 0, skipped: 0 } }),
      i18n: I18N,
      mode: "empty",
    })).toBe("所有项目均已是最新，暂无需要同步的项目")
  })

  it("idle：完成过一轮 → 已是最新；从未完成 → 尚未检查", () => {
    expect(formatNeedsSyncText({
      progress: makeProgress({ lastCheckedAt: 1_700_000_000_000 }),
      i18n: I18N,
      mode: "empty",
    })).toBe("所有项目均已是最新，暂无需要同步的项目")
    expect(formatNeedsSyncText({ progress: makeProgress({ lastCheckedAt: 0 }), i18n: I18N, mode: "empty" }))
      .toBe("尚未完成一轮远程检查")
  })

  it("缺失文案键时不抛错（降级为空串，不把 undefined 渲染到界面）", () => {
    const emptyI18n: Record<string, string> = {}
    expect(formatNeedsSyncText({ progress: makeProgress(), i18n: emptyI18n, mode: "empty" })).toBe("")
    expect(formatNeedsSyncText({ progress: makeProgress({ phase: "done" }), i18n: emptyI18n, mode: "empty" }))
      .toBe("")
  })

  it("未知 phase（类型外扩）返回 null，交回调用方既有分支", () => {
    const progress = makeProgress()
    // 模拟运行期出现了类型里还没有的阶段
    ;(progress as { phase: string }).phase = "future-phase"
    expect(formatNeedsSyncText({ progress, i18n: I18N, mode: "empty" })).toBeNull()
    expect(formatNeedsSyncText({ progress, i18n: I18N, mode: "progress" })).toBe("")
  })
})

describe("文案键与真实 i18n 对账", () => {
  // 桌面端与插件端的相对路径相同：features/gitPush/utils 往上三级都是各自的 src 根
  const zhCN = JSON.parse(
    readFileSync(fileURLToPath(new URL("../../../i18n/zh_CN.json", import.meta.url)), "utf8"),
  ) as { gitPush: Record<string, string> }

  it("formatNeedsSyncText 用到的每个键在 zh_CN.json 中都是非空文案", () => {
    // t() 是动态索引：util 里把键名写错时，死键护栏（json → 源码）抓不到，线上只会显示空白
    const bad = NEEDS_SYNC_TEXT_KEYS.filter((key) => {
      const text = zhCN.gitPush?.[key]
      return typeof text !== "string" || text.length === 0
    })
    expect(bad, `以下键在 zh_CN.json 的 gitPush 分组里缺失或为空：${bad.join("、")}`).toEqual([])
  })
})
