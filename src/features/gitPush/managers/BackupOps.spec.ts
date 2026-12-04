// BackupOps 目录隔离回归
//
// 锁住一件事：备份目录只按 basename 命名时，不同目录下的同名项目会共用一个目录，
// pruneBackups 只留 3 份 → 两个项目互相删掉对方的恢复点（不可再生）。
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, describe, expect, it } from "vitest"
import type { GitExecutor } from "./GitExecutor"
import { BackupOps } from "./BackupOps"

const ROOT = mkdtempSync(join(tmpdir(), "gp-backup-spec-"))
const executor = {} as GitExecutor

afterAll(() => {
  rmSync(ROOT, { recursive: true, force: true })
})

function ops(): BackupOps {
  return new BackupOps(executor, () => ROOT)
}

describe("BackupOps 备份目录", () => {
  it("不同父目录下的同名项目 → 不同备份目录（不会互相 prune）", async () => {
    const a = await ops().backupDirOf(join(ROOT, "a", "proj"))
    const b = await ops().backupDirOf(join(ROOT, "b", "proj"))
    expect(a).not.toBe(b)
    expect(a.startsWith(join(ROOT, "bfg-backups"))).toBe(true)
    // 目录名仍以可读的 basename 开头，便于人工排查
    expect(a).toContain("proj-")
    expect(b).toContain("proj-")
  })

  it("同一路径的不同写法（尾斜杠 / Windows 大小写）→ 同一备份目录", async () => {
    const base = join(ROOT, "stable", "proj")
    const trailing = `${base}${process.platform === "win32" ? "\\" : "/"}`
    expect(await ops().backupDirOf(base)).toBe(await ops().backupDirOf(trailing))
    if (process.platform === "win32") {
      expect(await ops().backupDirOf(base)).toBe(await ops().backupDirOf(base.toUpperCase()))
    }
  })

  it("bfg / reset 用途分目录，互不影响", async () => {
    const project = join(ROOT, "kinds", "proj")
    const bfg = await ops().backupDirOf(project, "bfg")
    const reset = await ops().backupDirOf(project, "reset")
    expect(bfg).not.toBe(reset)
  })

  it("deleteBackups 只删 .bundle，目录不存在视为 0", async () => {
    const project = join(ROOT, "delete", "proj")
    const dir = await ops().backupDirOf(project, "bfg")
    expect(await ops().deleteBackups(project, "bfg")).toBe(0)

    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, "a.bundle"), "x")
    writeFileSync(join(dir, "b.bundle"), "x")
    writeFileSync(join(dir, "keep.txt"), "x")

    expect(await ops().deleteBackups(project, "bfg")).toBe(2)
    expect(await ops().deleteBackups(project, "bfg")).toBe(0)
  })
})
