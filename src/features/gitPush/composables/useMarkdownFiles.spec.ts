/**
 * 项目根目录 Markdown 扫描与必需文档缺失判断。
 *
 * 重点锁住两条口径：只有成功扫描才能断言文件缺失；同名文档位于子目录或大小写不同时不能误判。
 */
import type { MdFileEntry } from "./useMarkdownFiles"
import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import {
  getMissingRootDocs,
  scanMarkdownFiles,
} from "./useMarkdownFiles"

const tempRoots: string[] = []

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "gp-markdown-files-"))
  tempRoots.push(root)
  return root
}

function entry(variant: MdFileEntry["variant"]): Pick<MdFileEntry, "variant"> {
  return { variant }
}

afterEach(() => {
  while (tempRoots.length) {
    rmSync(tempRoots.pop()!, { recursive: true, force: true })
  }
})

describe("getMissingRootDocs", () => {
  it("只有其他 Markdown 时同时缺少 README 与 AGENTS", () => {
    expect(getMissingRootDocs([entry("claude"), entry("other")])).toEqual([
      { variant: "readme", fileName: "README.md" },
      { variant: "agents", fileName: "AGENTS.md" },
    ])
  })

  it("只缺哪份就只报哪份", () => {
    expect(getMissingRootDocs([entry("readme")])).toEqual([
      { variant: "agents", fileName: "AGENTS.md" },
    ])
    expect(getMissingRootDocs([entry("agents")])).toEqual([
      { variant: "readme", fileName: "README.md" },
    ])
  })

  it("两份齐全时不报告缺失", () => {
    expect(getMissingRootDocs([entry("readme"), entry("agents")])).toEqual([])
  })
})

describe("scanMarkdownFiles", () => {
  it("成功扫描空目录是有效结果，由调用方据此判断缺失", () => {
    const root = makeRoot()
    const result = scanMarkdownFiles(root)
    expect(result).toEqual({ ok: true, entries: [] })
    if (result.ok) expect(getMissingRootDocs(result.entries)).toHaveLength(2)
  })

  it("只认根目录的 Markdown，文件名大小写不敏感", () => {
    const root = makeRoot()
    writeFileSync(join(root, "readme.MD"), "readme")
    writeFileSync(join(root, "Agents.md"), "agents")
    writeFileSync(join(root, "notes.MD"), "notes")
    mkdirSync(join(root, "docs"))
    writeFileSync(join(root, "docs", "README.md"), "nested")

    const result = scanMarkdownFiles(root)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.entries.map((item) => item.name)).toEqual(["readme.MD", "Agents.md", "notes.MD"])
    expect(getMissingRootDocs(result.entries)).toEqual([])
  })

  it("目录不存在或路径是文件时返回不可用，而不是空清单", () => {
    const root = makeRoot()
    const file = join(root, "not-a-directory")
    writeFileSync(file, "x")

    expect(scanMarkdownFiles(join(root, "missing"))).toEqual({ ok: false })
    expect(scanMarkdownFiles(file)).toEqual({ ok: false })
    expect(scanMarkdownFiles("")).toEqual({ ok: false })
  })

  it("目录内容变化使目录 mtime 缓存失效", () => {
    const root = makeRoot()
    const first = scanMarkdownFiles(root)
    expect(first.ok && first.entries).toEqual([])

    writeFileSync(join(root, "README.md"), "readme")
    const later = new Date(Date.now() + 2000)
    utimesSync(root, later, later)

    const second = scanMarkdownFiles(root)
    expect(second.ok).toBe(true)
    if (!second.ok) return
    expect(second.entries.map((item) => item.variant)).toEqual(["readme"])
    expect(getMissingRootDocs(second.entries).map((doc) => doc.fileName)).toEqual(["AGENTS.md"])
  })

  it("指向普通文件的符号链接算存在，断链不算", () => {
    const root = makeRoot()
    const target = join(root, "actual.md")
    writeFileSync(target, "agents")
    try {
      symlinkSync(target, join(root, "AGENTS.md"), "file")
      symlinkSync(join(root, "gone.md"), join(root, "README.md"), "file")
    } catch {
      // Windows 未开启开发者模式时创建符号链接会失败；其余用例仍守住院根口径。
      return
    }

    const result = scanMarkdownFiles(root)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.entries.map((item) => item.name)).toEqual(["AGENTS.md", "actual.md"])
    expect(getMissingRootDocs(result.entries)).toEqual([
      { variant: "readme", fileName: "README.md" },
    ])
  })
})
