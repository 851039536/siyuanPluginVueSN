import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"
import * as crypto from "node:crypto"

vi.mock("@/api", () => ({ getWorkspaceDir: vi.fn(async () => "") }))

import { commitStagedFile } from "./videoFs"
import type { VideoRuntime } from "./videoRuntime"

const runtime = { fs, path, crypto } as unknown as VideoRuntime
let workDir = ""

beforeEach(() => {
  workDir = fs.mkdtempSync(path.join(os.tmpdir(), "video-fs-spec-"))
})

afterEach(() => {
  fs.rmSync(workDir, { recursive: true, force: true })
})

describe("commitStagedFile", () => {
  it("目标文件已存在且未允许覆盖时保留原文件并生成不冲突名称", async () => {
    const target = path.join(workDir, "merged.mp4")
    const staged = path.join(workDir, ".video-staging-test.mp4")
    fs.writeFileSync(target, "original")
    fs.writeFileSync(staged, "new-output")

    const result = await commitStagedFile(runtime, staged, target, false)

    expect(result.outputPath).toBe(path.join(workDir, "merged (1).mp4"))
    expect(result.renamedForCollision).toBe(true)
    expect(fs.readFileSync(target, "utf8")).toBe("original")
    expect(fs.readFileSync(result.outputPath, "utf8")).toBe("new-output")
    expect(fs.existsSync(staged)).toBe(false)
  })

  it("明确允许覆盖时才替换目标且不遗留备份文件", async () => {
    const target = path.join(workDir, "out.mp4")
    const staged = path.join(workDir, ".video-staging-overwrite.mp4")
    fs.writeFileSync(target, "old")
    fs.writeFileSync(staged, "new")

    const result = await commitStagedFile(runtime, staged, target, true)

    expect(result.overwritten).toBe(true)
    expect(fs.readFileSync(target, "utf8")).toBe("new")
    expect(fs.readdirSync(workDir).filter((name) => name.startsWith(".video-backup-"))).toEqual([])
  })
})
