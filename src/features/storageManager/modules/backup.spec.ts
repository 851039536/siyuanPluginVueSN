import type { Plugin } from "siyuan"
import type { StorageContext } from "./context"
/**
 * 数据管理 - 备份 zip 解析回归测试
 *
 * 关键回归：
 * 1. SiYuan `saveData` 对字符串值原样落盘（`xsmall` / `head`），不是合法 JSON；
 * 2. 旧备份里的 plugin.db 必须跳过（插件已移除 SQLite），但 JSON 槽仍要还原；
 * 3. git-push-index 文件槽通过 fileSource 整目录写回。
 */
import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"
import JSZip from "jszip"
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest"
import { loadBackupZip } from "./backup"

const ctx = {
  plugin: {} as Plugin,
  dataDir: "/nonexistent",
  fs,
  path,
} as StorageContext

const tempDirs: string[] = []

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "backup-spec-"))
  tempDirs.push(dir)
  return dir
}

async function makeZipFile(entries: Record<string, string | Uint8Array>): Promise<File> {
  const zip = new JSZip()
  for (const [name, content] of Object.entries(entries)) {
    zip.file(name, content)
  }
  const buffer = await zip.generateAsync({ type: "nodebuffer" })
  return new File([new Uint8Array(buffer)], "sn-plugin.zip", { type: "application/zip" })
}

beforeEach(() => {
  ctx.dataDir = makeTempDir()
})

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, {
      recursive: true,
      force: true,
    })
  }
})

describe("loadBackupZip", () => {
  it("字符串槽按原始文本读入，不产生 invalidJson", async () => {
    const file = await makeZipFile({
      "component-preview-size": "xsmall",
      "git-push-branch-mode": "head",
    })
    const {
      payload,
      report,
    } = await loadBackupZip(file)

    expect(report.failed).toEqual([])
    expect(payload?.slots["component-preview-size"]).toBe("xsmall")
    expect(payload?.slots["git-push-branch-mode"]).toBe("head")
  })

  it("对象槽保留原文件文本（写回时 saveData 原样落盘）", async () => {
    const raw = "{\"aiApiKeys\":\"enc:xxx\"}"
    const file = await makeZipFile({ "plugin-settings": raw })
    const {
      payload,
      report,
    } = await loadBackupZip(file)

    expect(report.failed).toEqual([])
    expect(payload?.slots["plugin-settings"]).toBe(raw)
  })

  it("旧备份中的 plugin.db 被跳过，JSON 槽仍可还原", async () => {
    const file = await makeZipFile({
      "component-preview-size": "small",
      "plugin.db": new Uint8Array([1, 2, 3]),
    })
    const {
      payload,
      report,
    } = await loadBackupZip(file)

    expect(report.failed).toEqual([])
    expect(report.skipped).toContainEqual({
      slotId: "core.pluginDb",
      reason: "sqliteRemoved",
    })
    expect(payload?.slots["component-preview-size"]).toBe("small")
  })

  it("git-push-index 通过 fileSource 整目录写回", async () => {
    const file = await makeZipFile({
      "git-push-index/a.commits.ndjson": "{\"h\":1}\n",
    })
    const {
      payload,
      report,
      fileSource,
    } = await loadBackupZip(file)

    expect(payload).not.toBeNull()
    expect(report.failed).toEqual([])
    expect(fileSource).not.toBeNull()
    const count = await fileSource!.write(ctx)
    expect(count).toBe(1)
    expect(fs.readFileSync(path.join(ctx.dataDir, "git-push-index", "a.commits.ndjson"), "utf8")).toBe("{\"h\":1}\n")
  })

  it("没有可还原数据时显式失败", async () => {
    const file = await makeZipFile({ "unrelated.txt": "x" })
    const {
      payload,
      report,
    } = await loadBackupZip(file)

    expect(payload).toBeNull()
    expect(report.failed).toContainEqual({
      slotId: "*",
      error: "noRestorableData",
    })
  })

  it("只有路径逃逸条目时视为没有可还原数据，且不写入任何文件", async () => {
    const file = await makeZipFile({ "git-push-index/../evil.txt": "x" })

    const {
      payload,
      report,
      fileSource,
    } = await loadBackupZip(file)

    expect(payload).toBeNull()
    expect(fileSource).toBeNull()
    expect(report.failed).toContainEqual({
      slotId: "*",
      error: "noRestorableData",
    })
    expect(fs.existsSync(path.join(ctx.dataDir, "..", "evil.txt"))).toBe(false)
  })

  it("混合包只写入安全条目，路径逃逸条目被忽略", async () => {
    const file = await makeZipFile({
      "git-push-index/ok.ndjson": "ok",
      "git-push-index/../evil.txt": "bad",
    })
    const {
      payload,
      fileSource,
    } = await loadBackupZip(file)

    expect(payload).not.toBeNull()
    const count = await fileSource!.write(ctx)
    expect(count).toBe(1)
    expect(fs.existsSync(path.join(ctx.dataDir, "git-push-index", "ok.ndjson"))).toBe(true)
    expect(fs.existsSync(path.join(ctx.dataDir, "evil.txt"))).toBe(false)
  })

  it("运行期不可还原的文件槽逐项报告跳过原因，不再静默忽略", async () => {
    const file = await makeZipFile({
      "component-preview-size": "small",
      "cover/logo.png": new Uint8Array([1, 2, 3]),
    })
    const {
      payload,
      report,
    } = await loadBackupZip(file)

    expect(payload).not.toBeNull()
    expect(report.skipped).toContainEqual({
      slotId: "imageCreation.coverFiles",
      reason: "manualRestoreRequired",
    })
  })

  it("新索引写入失败时保留原索引目录与文件", async () => {
    const oldDir = path.join(ctx.dataDir, "git-push-index")
    fs.mkdirSync(oldDir, { recursive: true })
    fs.writeFileSync(path.join(oldDir, "old.ndjson"), "old")

    const file = await makeZipFile({ "git-push-index/new.ndjson": "new" })
    const { fileSource } = await loadBackupZip(file)
    const failingCtx = {
      ...ctx,
      fs: {
        ...fs,
        writeFileSync: () => {
          throw new Error("disk full")
        },
      },
    } as StorageContext

    await expect(fileSource!.write(failingCtx)).rejects.toThrow("disk full")
    expect(fs.readFileSync(path.join(oldDir, "old.ndjson"), "utf8")).toBe("old")
    expect(fs.existsSync(path.join(oldDir, "new.ndjson"))).toBe(false)
  })
})
