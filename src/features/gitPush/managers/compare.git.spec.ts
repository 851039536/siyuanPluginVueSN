// 分支对比（F8）对**真实 git 仓库**的语义单测。
//
// 重点验证「三点 diff + 两点提交列表」的口径差：
//   · diff 从共同祖先起算（基线独有改动不应出现）；
//   · 提交列表只列目标侧独有提交（基线独有提交不应出现）。
import { execFileSync } from "node:child_process"
import type { GitPushStorage } from "../types/storage"
import {
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  afterAll,
  describe,
  expect,
  it,
} from "vitest"
import { CompareOps } from "./CompareOps"
import { GitExecutor } from "./GitExecutor"

const ISOLATED_ENV: NodeJS.ProcessEnv = (() => {
  const dir = mkdtempSync(join(tmpdir(), "gp-gitcfg-compare-"))
  const globalCfg = join(dir, "gitconfig")
  const systemCfg = join(dir, "gitsystemconfig")
  writeFileSync(globalCfg, "")
  writeFileSync(systemCfg, "")
  return {
    ...process.env,
    GIT_CONFIG_GLOBAL: globalCfg,
    GIT_CONFIG_SYSTEM: systemCfg,
    GIT_CONFIG_NOSYSTEM: "1",
    TZ: "UTC",
    LC_ALL: "C",
    LANG: "C",
  }
})()

process.env.GIT_CONFIG_GLOBAL = ISOLATED_ENV.GIT_CONFIG_GLOBAL
process.env.GIT_CONFIG_SYSTEM = ISOLATED_ENV.GIT_CONFIG_SYSTEM
process.env.GIT_CONFIG_NOSYSTEM = "1"

function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    windowsHide: true,
    env: ISOLATED_ENV,
  })
}

function createOps(): CompareOps {
  return new CompareOps(new GitExecutor({} as GitPushStorage))
}

const created: string[] = []

/** main 与 feature 各有一条独有提交，且 feature 改了 a.txt */
function initDivergedRepo(): string {
  const repo = mkdtempSync(join(tmpdir(), "gp-compare-spec-"))
  created.push(repo)
  git(repo, ["init", "-q", "-b", "main"])
  git(repo, ["config", "user.email", "t@example.com"])
  git(repo, ["config", "user.name", "tester"])
  git(repo, ["config", "core.autocrlf", "false"])
  git(repo, ["config", "commit.gpgsign", "false"])
  writeFileSync(join(repo, "a.txt"), "base\n")
  git(repo, ["add", "."])
  git(repo, ["commit", "-q", "-m", "chore: base"])

  git(repo, ["checkout", "-q", "-b", "feature"])
  writeFileSync(join(repo, "feature.txt"), "feature\n")
  git(repo, ["add", "."])
  git(repo, ["commit", "-q", "-m", "feat: feature file"])
  writeFileSync(join(repo, "a.txt"), "feature\n")
  git(repo, ["commit", "-q", "-am", "feat: feature edit"])

  git(repo, ["checkout", "-q", "main"])
  writeFileSync(join(repo, "main-only.txt"), "main\n")
  git(repo, ["add", "."])
  git(repo, ["commit", "-q", "-m", "chore: main only"])
  return repo
}

afterAll(() => {
  for (const repo of created) {
    try {
      rmSync(repo, {
        recursive: true,
        force: true,
      })
    } catch {
      /* 忽略 */
    }
  }
})

describe("CompareOps —— 摘要", () => {
  it("提交列表只含目标侧独有提交（两点语义）", async () => {
    const repo = initDivergedRepo()

    const summary = await createOps().compareRefs(repo, "main", "feature")

    expect(summary.commits).toHaveLength(2)
    const subjects = summary.commits.map((entry) => entry.subject)
    expect(subjects).toEqual(expect.arrayContaining(["feat: feature edit", "feat: feature file"]))
    expect(subjects).not.toContain("chore: main only")
  }, 30_000)

  it("文件清单从共同祖先起算（三点语义）：不含基线独有文件", async () => {
    const repo = initDivergedRepo()

    const summary = await createOps().compareRefs(repo, "main", "feature")

    const paths = summary.files.map((entry) => entry.path).sort()
    expect(paths).toEqual(["a.txt", "feature.txt"])
    expect(paths).not.toContain("main-only.txt")
    const added = summary.files.find((entry) => entry.path === "feature.txt")
    expect(added?.status).toBe("added")
  }, 30_000)

  it("同一个 ref 对比返回空结果（不是报错）", async () => {
    const repo = initDivergedRepo()
    const summary = await createOps().compareRefs(repo, "main", "main")
    expect(summary.commits).toEqual([])
    expect(summary.files).toEqual([])
    expect(summary.noCommonBase).toBe(false)
    expect(summary.mergeBase?.hash).toBe(git(repo, ["rev-parse", "main"]).trim())
    expect(summary.baseOnly).toBe(0)
    expect(summary.targetOnly).toBe(0)
  }, 30_000)

  it("非法 ref 明确报错", async () => {
    const repo = initDivergedRepo()
    await expect(createOps().compareRefs(repo, "main", "no-such-branch"))
      .rejects.toThrow("对比目标不存在")
  }, 30_000)

  it("返回 merge-base 完整 / 短 hash、标题与双向计数", async () => {
    const repo = initDivergedRepo()

    const summary = await createOps().compareRefs(repo, "main", "feature")

    const mergeBaseHash = git(repo, ["merge-base", "main", "feature"]).trim()
    expect(summary.noCommonBase).toBe(false)
    expect(summary.mergeBase).toEqual({
      hash: mergeBaseHash,
      shortHash: git(repo, ["rev-parse", "--short", mergeBaseHash]).trim(),
      subject: "chore: base",
    })
    expect(summary.baseOnly).toBe(1)
    expect(summary.targetOnly).toBe(2)
  }, 30_000)

  it("无共同祖先时返回明确的 noCommonBase，不执行三点 diff", async () => {
    const repo = initDivergedRepo()
    git(repo, ["checkout", "-q", "--orphan", "orphan"])
    git(repo, ["rm", "-q", "-rf", "."])
    writeFileSync(join(repo, "orphan.txt"), "orphan\n")
    git(repo, ["add", "-A"])
    git(repo, ["commit", "-q", "-m", "orphan: root"])
    git(repo, ["checkout", "-q", "main"])

    const summary = await createOps().compareRefs(repo, "main", "orphan")

    expect(summary.noCommonBase).toBe(true)
    expect(summary.mergeBase).toBeNull()
    expect(summary.files).toEqual([])
    expect(summary.commits.map((entry) => entry.subject)).toContain("orphan: root")
    expect(summary.baseOnly).toBe(2)
    expect(summary.targetOnly).toBe(1)
  }, 30_000)

  it("列出本地 / 远程跟踪 ref，当前分支置顶并排除 origin/HEAD", async () => {
    const repo = initDivergedRepo()
    const mainSha = git(repo, ["rev-parse", "main"]).trim()
    const featureSha = git(repo, ["rev-parse", "feature"]).trim()
    git(repo, ["update-ref", "refs/remotes/origin/main", mainSha])
    git(repo, ["update-ref", "refs/remotes/origin/feature/demo", featureSha])
    git(repo, ["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main"])

    const refs = await createOps().listCompareRefs(repo)
    const names = refs.map((item) => item.name)

    expect(names.slice(0, 2)).toEqual(["main", "feature"])
    expect(names).toContain("origin/main")
    expect(names).toContain("origin/feature/demo")
    expect(names).not.toContain("origin/HEAD")
    expect(refs[0]).toMatchObject({
      name: "main",
      kind: "local",
      current: true,
      shortHash: git(repo, ["rev-parse", "--short", "main"]).trim(),
    })
    expect(refs[0].date).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    expect(refs.find((item) => item.name === "origin/main")?.kind).toBe("remote")
  }, 30_000)
})

describe("CompareOps —— 单文件补丁", () => {
  it("返回该文件的三点补丁", async () => {
    const repo = initDivergedRepo()

    const result = await createOps().compareFile(repo, "main", "feature", "a.txt")

    expect(result.status).toBe("ok")
    expect(result.text).toContain("-base")
    expect(result.text).toContain("+feature")
  }, 30_000)

  it("路径不在差异内时返回 empty", async () => {
    const repo = initDivergedRepo()
    const result = await createOps().compareFile(repo, "main", "feature", "main-only.txt")
    expect(result.status).toBe("empty")
    expect(result.text).toBe("")
  }, 30_000)

  it("钉住快照：摘要后移动 ref、透传 OID 取补丁仍为打开时刻内容", async () => {
    const repo = initDivergedRepo()
    const ops = createOps()

    const summary = await ops.compareRefs(repo, "main", "feature")
    const baseOidBefore = git(repo, ["rev-parse", "main"]).trim()
    const targetOidBefore = git(repo, ["rev-parse", "feature"]).trim()
    expect(summary.baseOid).toBe(baseOidBefore)
    expect(summary.targetOid).toBe(targetOidBefore)

    // 快照之后把 feature 推到新提交（a.txt 改为 moved）：ref 已漂移
    git(repo, ["checkout", "-q", "feature"])
    writeFileSync(join(repo, "a.txt"), "moved\n")
    git(repo, ["commit", "-q", "-am", "feat: moved"])
    git(repo, ["checkout", "-q", "main"])

    // 透传快照 OID：补丁应仍为打开时刻的 feature 内容（+feature），
    // 而非漂移后 ref 的新内容（+moved）——保证列表与补丁同源
    const pinned = await ops.compareFile(repo, "main", "feature", "a.txt", {
      baseOid: summary.baseOid,
      targetOid: summary.targetOid,
    })
    expect(pinned.status).toBe("ok")
    expect(pinned.text).toContain("+feature")
    expect(pinned.text).not.toContain("+moved")

    // 不传 OID 则按漂移后的 ref 名解析：取到新内容（证明 OID 透传确实改变了取数对象）
    const live = await ops.compareFile(repo, "main", "feature", "a.txt")
    expect(live.text).toContain("+moved")
  }, 30_000)
})

describe("CompareOps —— 工作区对比", () => {
  it("包含暂存 + 未暂存改动，排除未跟踪文件，提交列表仍为空", async () => {
    const repo = initDivergedRepo()
    writeFileSync(join(repo, "a.txt"), "worktree\n")
    writeFileSync(join(repo, "staged.txt"), "staged\n")
    git(repo, ["add", "staged.txt"])
    writeFileSync(join(repo, "untracked.txt"), "untracked\n")

    const ops = createOps()
    const summary = await ops.compareRefs(repo, "main", "main", { includeWorktree: true })

    expect(summary.noCommonBase).toBe(false)
    expect(summary.commits).toEqual([])
    expect(summary.baseOnly).toBe(0)
    expect(summary.targetOnly).toBe(0)
    expect(summary.files.map((entry) => entry.path).sort()).toEqual(["a.txt", "staged.txt"])
    expect(summary.files.find((entry) => entry.path === "a.txt")?.status).toBe("modified")
    expect(summary.files.find((entry) => entry.path === "staged.txt")?.status).toBe("added")

    const diff = await ops.compareFile(repo, "main", "main", "a.txt", { includeWorktree: true })
    expect(diff.status).toBe("ok")
    expect(diff.text).toContain("-base")
    expect(diff.text).toContain("+worktree")
  }, 30_000)

  it("目标不是当前分支时拒绝工作区模式", async () => {
    const repo = initDivergedRepo()
    await expect(createOps().compareRefs(repo, "main", "feature", { includeWorktree: true }))
      .rejects.toThrow("当前分支")
    await expect(createOps().compareFile(repo, "main", "feature", "a.txt", { includeWorktree: true }))
      .rejects.toThrow("当前分支")
  }, 30_000)

  it("工作区二进制文件单独标记为 binary", async () => {
    const repo = initDivergedRepo()
    writeFileSync(join(repo, "blob.bin"), Buffer.from([0, 1, 2, 0, 255]))
    git(repo, ["add", "blob.bin"])

    const result = await createOps().compareFile(repo, "main", "main", "blob.bin", { includeWorktree: true })

    expect(result.status).toBe("binary")
  }, 30_000)
})
