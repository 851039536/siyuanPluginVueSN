// src/features/gitPush/managers/GitPushManager.env.spec.ts — 账号环境解析的并发回归（插件侧）
//
// 背景：Git ≥2.31 的令牌注入（GIT_CONFIG_COUNT）要先探测一次 `git --version`。旧实现用
// `gitVersionChecking` 开关让「探测期间的其它命令」直接跳过账号环境解析，于是多远程推送 /
// 并行预检 ls-remote 在会话第一次网络操作时会丢掉令牌与 GIT_AUTHOR_*：
// 表现为「个别平台第一次 401/403，重试就好」以及「探测窗口内的提交用了系统身份」。
//
// 本测试锁住修复后的不变量：
//   ① 探测在途时并发发起的命令**仍然拿到**账号环境（等待同一次探测，而不是跳过）；
//   ② 探测命令自身带 skipEnvResolver，不走账号环境解析（否则会等待自己 → 死锁）。
//
// ⚠️ 与桌面端的差异：插件的 `init()` 还会通过宿主 `plugin.addDock` 挂 Dock，单测环境没有宿主，
//    故这里只做账号环境所需的初始化（加载账号 + 注册 resolver），其余断言与桌面端逐字一致。
import type { Plugin } from "siyuan"
import {
  afterEach,
  describe,
  expect,
  it,
  vi,
} from "vitest"
import { GitPushManager } from "../GitPushManager"
import { UNGROUPED_ID } from "../types/storage"

/** 最小可用插件后端：loadData/saveData 落内存 Map */
function makePlugin(seed: Record<string, unknown> = {}) {
  const data = new Map<string, unknown>(Object.entries(seed))
  const plugin = {
    loadData: async (key: string) => (data.has(key) ? structuredClone(data.get(key)) : null),
    saveData: async (key: string, value: unknown) => {
      data.set(key, structuredClone(value))
      return true
    },
    // 插件侧构造时会注册独立窗口页签模型（addTab 必须同步注册），单测只需空实现
    addTab: () => {},
    removeTab: () => {},
  }
  return plugin as unknown as Plugin
}

const PROJECT_PATH = "/repos/p1"

function seed() {
  return {
    "git-push-projects": [{
      id: "p1",
      name: "p1",
      path: PROJECT_PATH,
      categoryId: UNGROUPED_ID,
      addedAt: 1,
    }],
    // 只有提交身份、没有令牌：不必触碰加密，仍能验证「探测期间是否跳过环境解析」
    "git-push-profiles": [{
      id: "pp1",
      label: "账号A",
      gitName: "测试身份",
      gitEmail: "t@example.com",
      sshKeyPath: "",
      credentials: [],
    }],
    "git-push-default-profile": "pp1",
  }
}

/** 取私有方法/字段（本模块只能这样触达：它们刻意不对外暴露） */
function internals(manager: GitPushManager) {
  return manager as unknown as {
    resolveGitEnv: (cwd: string, args: string[]) => Promise<Record<string, string> | undefined>
    pushProfiles: { load: () => Promise<void> }
    executor: {
      execGit: (...args: unknown[]) => Promise<string>
      setEnvResolver: (fn: (cwd: string, args: string[]) => Promise<Record<string, string> | undefined>) => void
    }
  }
}

/** 插件侧初始化：只加载账号并注册 resolver（不挂 Dock） */
async function initAccountEnv(manager: GitPushManager): Promise<void> {
  const m = internals(manager)
  await m.pushProfiles.load()
  m.executor.setEnvResolver((cwd, args) => m.resolveGitEnv(cwd, args))
}

describe("GitPushManager 账号环境解析", () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it("版本探测在途时，并发命令仍拿到提交身份（不会跳过环境解析）", async () => {
    const manager = new GitPushManager(makePlugin(seed()))
    await initAccountEnv(manager)
    const m = internals(manager)
    const resolveGitEnv = m.resolveGitEnv.bind(manager)
    const { executor } = m

    // 让探测真正「在途」：延迟 --version 的返回，并记住它是否带了 skipEnvResolver
    let probeCallOptions: unknown
    vi.spyOn(executor, "execGit").mockImplementation(async (...call: unknown[]) => {
      const args = call[1] as string[]
      if (args[0] === "--version") {
        probeCallOptions = call[5]
        await new Promise((resolve) => setTimeout(resolve, 30))
        return "git version 2.40.0"
      }
      return ""
    })

    const probe = manager.checkGitConfigEnvSupport()
    // 等探测进入 execGit（check 内部先读项目列表），再发起并发解析
    await new Promise((resolve) => setTimeout(resolve, 0))

    const [a, b] = await Promise.all([
      resolveGitEnv(PROJECT_PATH, ["push", "origin", "main"]),
      resolveGitEnv(PROJECT_PATH, ["push", "origin", "main"]),
    ])
    await probe

    expect(a?.GIT_AUTHOR_NAME).toBe("测试身份")
    expect(a?.GIT_AUTHOR_EMAIL).toBe("t@example.com")
    expect(b?.GIT_AUTHOR_NAME).toBe("测试身份")
    // 探测命令自身必须跳过环境解析，否则会等待自己发起的探测（死锁）
    expect(probeCallOptions).toMatchObject({ skipEnvResolver: true })
    expect(manager.getGitConfigEnvSupported()).toBe(true)

    manager.destroy()
  })

  it("探测完成后并发命令同样拿到账号环境（正常路径不回退）", async () => {
    const manager = new GitPushManager(makePlugin(seed()))
    await initAccountEnv(manager)
    const m = internals(manager)
    const resolveGitEnv = m.resolveGitEnv.bind(manager)

    vi.spyOn(m.executor, "execGit").mockImplementation(async (...call: unknown[]) => {
      const args = call[1] as string[]
      return args[0] === "--version" ? "git version 2.40.0" : ""
    })

    expect(await manager.checkGitConfigEnvSupport()).toBe(true)
    const env = await resolveGitEnv(PROJECT_PATH, ["push", "origin", "main"])
    expect(env?.GIT_AUTHOR_NAME).toBe("测试身份")
    expect(env?.GIT_CONFIG_COUNT).toBeUndefined()

    manager.destroy()
  })

  it("非网络命令也带提交身份（本地提交的作者覆盖不受影响）", async () => {
    const manager = new GitPushManager(makePlugin(seed()))
    await initAccountEnv(manager)
    const resolveGitEnv = internals(manager).resolveGitEnv.bind(manager)

    const env = await resolveGitEnv(PROJECT_PATH, ["commit", "-m", "x"])
    expect(env?.GIT_AUTHOR_NAME).toBe("测试身份")
    expect(env?.GIT_TERMINAL_PROMPT).toBeUndefined()

    manager.destroy()
  })
})
