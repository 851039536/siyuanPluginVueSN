// 本地敏感信息标记读写（假 manager storage）：写成功才生效、失败不隐藏、刷新后可撤销。
import type { GitPushManager, SecretFinding } from "../types"
import { describe, expect, it } from "vitest"
import { useSecretResolutions } from "./useSecretResolutions"

const i18n = {
  repoCleanSecretMarkLoadFailed: "读取本地标记失败",
  repoCleanSecretMarkSaveFailed: "保存本地标记失败",
  repoCleanSecretMarkKeyLoadFailed: "读取密钥失败",
  repoCleanSecretMarkKeySaveFailed: "保存密钥失败",
  repoCleanSecretMarkCryptoUnavailable: "不能生成标记依据",
  repoCleanSecretMarkUnavailable: "本地标记不可用",
}

function finding(overrides: Partial<SecretFinding> = {}): SecretFinding {
  return {
    id: "f1",
    ruleId: "githubToken",
    category: "vcs",
    severity: "critical",
    masked: "ghp_…6789",
    path: "a.ts",
    line: 1,
    commit: "abc",
    commitSubject: "add",
    author: "tester",
    committedAt: "2026-01-01T00:00:00.000Z",
    occurrences: 1,
    locations: [],
    action: "replace",
    replaceRule: "ghp_secret==>***REMOVED***",
    resolutionKey: "a".repeat(64),
    evidence: "b".repeat(64),
    ...overrides,
  }
}

function fake(initial?: { resolutions?: unknown, key?: unknown }) {
  const state: { resolutions: unknown, key: unknown } = {
    resolutions: initial?.resolutions ?? null,
    key: initial?.key ?? null,
  }
  let failSave = false
  let failRead = false
  const storage = {
    secretResolutionKey: {
      loadSafe: async () => failRead ? { ok: false, error: new Error("disk") } : { ok: true, value: state.key },
      // 替身须同时满足两层：底层布尔契约（成功 true / 失败抛错供 strictSave 收敛）。
      // 只抛错不返回 true 会被 strictSave 误判失败（undefined !== true 的否定），故成功时显式 return true
      save: async (value: unknown) => { if (failSave) throw new Error("disk full"); state.key = value; return true },
    },
    secretResolutions: {
      loadSafe: async () => failRead ? { ok: false, error: new Error("disk") } : { ok: true, value: state.resolutions },
      save: async (value: unknown) => { if (failSave) throw new Error("disk full"); state.resolutions = value; return true },
    },
  }
  return {
    manager: { storage } as unknown as GitPushManager,
    state,
    failSave: (value: boolean) => { failSave = value },
    failRead: (value: boolean) => { failRead = value },
  }
}

describe("useSecretResolutions", () => {
  it("首次生成密钥并随标记保存；只写摘要，重新创建 composable 仍能撤销", async () => {
    const env = fake()
    const first = useSecretResolutions(env.manager, i18n)
    await first.ensureReady()
    expect(await first.ensureMarkerKey()).toMatch(/^[0-9a-f]{64}$/)
    expect(env.state.key).toMatchObject({ version: 1 })

    const ok = await first.mark("/repo/a", finding(), "cleaned", "all")
    expect(ok).toBe(true)
    expect(Object.keys(first.marksFor("/repo/a"))).toEqual(["a".repeat(64)])
    expect(first.revision()).not.toBe("")
    const json = JSON.stringify(env.state.resolutions)
    expect(json).not.toContain("ghp_")
    expect(json).not.toContain("a.ts")
    expect(json).not.toContain("masked")

    const second = useSecretResolutions(env.manager, i18n)
    await second.ensureReady()
    expect(second.marksFor("/repo/a")["a".repeat(64)].kind).toBe("cleaned")
    expect(second.marksFor("/repo/b")).toEqual({})
    expect(await second.unmark("/repo/a", finding())).toBe(true)
    expect(second.marksFor("/repo/a")).toEqual({})
  })

  it("保存失败时不更新内存、不隐藏命中，并给出错误", async () => {
    const env = fake()
    const state = useSecretResolutions(env.manager, i18n)
    await state.ensureReady()
    env.failSave(true)
    expect(await state.mark("/repo/a", finding(), "cleaned", "all")).toBe(false)
    expect(state.marksFor("/repo/a")).toEqual({})
    expect(state.writeError.value).toContain("保存本地标记失败")
  })

  it("读取失败时全部按未标记处理，且禁止写入", async () => {
    const env = fake()
    env.failRead(true)
    const state = useSecretResolutions(env.manager, i18n)
    await state.ensureReady()
    expect(state.loadError.value).toContain("读取本地标记失败")
    expect(state.marksFor("/repo/a")).toEqual({})
    expect(await state.mark("/repo/a", finding(), "cleaned", "all")).toBe(false)
    expect(state.marksFor("/repo/a")).toEqual({})
  })

  it("证据变化后重新标记会覆盖同一密钥值的旧基线", async () => {
    const env = fake()
    const state = useSecretResolutions(env.manager, i18n)
    await state.ensureReady()
    await state.mark("/repo/a", finding(), "cleaned", "all")
    await state.mark("/repo/a", finding({ evidence: "c".repeat(64) }), "falsePositive", "recent")
    const mark = state.marksFor("/repo/a")["a".repeat(64)]
    expect(mark).toMatchObject({ kind: "falsePositive", evidence: "c".repeat(64), scope: "recent" })
  })
})
