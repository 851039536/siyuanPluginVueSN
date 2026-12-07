// `git log -p` 解析单测（纯函数）：提交头 / hunk 行号 / 二进制 / 引号路径 / 内容伪装成头部
import { describe, expect, it } from "vitest"
import { createSecretLogParser, parseCommitHeader, parseDiffGitPath, parseHunkNewStart, parsePlusPath } from "./secretScanParse"
import type { SecretCommitMeta } from "./secretScanParse"

/** 事件收集器：把 parser 回调压成可断言的数组 */
function collect() {
  const commits: SecretCommitMeta[] = []
  const files: string[] = []
  const binaries: string[] = []
  const added: Array<{ line: string, lineNo: number }> = []
  const parser = createSecretLogParser({
    onCommit: (meta) => commits.push(meta),
    onFile: (path) => files.push(path),
    onAddedLine: (line, lineNo) => added.push({ line, lineNo }),
    onBinaryFile: (path) => binaries.push(path),
  })
  return { parser, commits, files, binaries, added }
}

const HEADER = "\u0001abc123\u0002张三\u0002zhang@example.com\u00021700000000\u0002feat: 测试"

describe("secretScanParse：提交头", () => {
  it("解析 hash / 作者 / 邮箱 / 时间 / 标题", () => {
    const meta = parseCommitHeader(HEADER)
    expect(meta).toMatchObject({
      hash: "abc123",
      author: "张三",
      authorEmail: "zhang@example.com",
      epoch: 1700000000,
      subject: "feat: 测试",
    })
    expect(meta?.committedAt).toBe(new Date(1700000000 * 1000).toISOString())
  })

  it("非提交头返回 null", () => {
    expect(parseCommitHeader("+普通内容")).toBeNull()
    expect(parseCommitHeader("\u0001只有一段")).toBeNull()
  })
})

describe("secretScanParse：hunk 与新增行", () => {
  it("多 hunk 的行号正确，文件只回调一次", () => {
    const { parser, commits, files, added } = collect()
    parser.feed(HEADER)
    parser.feed("diff --git a/a.txt b/a.txt")
    parser.feed("index 111..222 100644")
    parser.feed("--- a/a.txt")
    parser.feed("+++ b/a.txt")
    parser.feed("@@ -1,0 +2,1 @@")
    parser.feed("+secret-1")
    parser.feed("@@ -10,0 +20,2 @@")
    parser.feed("+secret-2")
    parser.feed("+secret-3")

    expect(commits).toHaveLength(1)
    expect(files).toEqual(["a.txt"])
    expect(added).toEqual([
      { line: "secret-1", lineNo: 2 },
      { line: "secret-2", lineNo: 20 },
      { line: "secret-3", lineNo: 21 },
    ])
  })

  it("删除行不推进新文件行号；上下文行推进会", () => {
    const { parser, added } = collect()
    parser.feed(HEADER)
    parser.feed("diff --git a/a.txt b/a.txt")
    parser.feed("--- a/a.txt")
    parser.feed("+++ b/a.txt")
    parser.feed("@@ -1,3 +1,3 @@")
    parser.feed("-old")
    parser.feed("+new")
    parser.feed(" keep")
    parser.feed("+next")

    expect(added).toEqual([
      { line: "new", lineNo: 1 },
      { line: "next", lineNo: 3 },
    ])
  })

  it("hunk 内容伪装成 `+++` / `@@` 时仍按内容处理", () => {
    const { parser, files, added } = collect()
    parser.feed(HEADER)
    parser.feed("diff --git a/a.txt b/a.txt")
    parser.feed("--- a/a.txt")
    parser.feed("+++ b/a.txt")
    parser.feed("@@ -1,0 +1,2 @@")
    parser.feed("++++ b/fake")
    parser.feed("+@@ not-a-header")

    expect(files).toEqual(["a.txt"])
    expect(added).toEqual([
      { line: "+++ b/fake", lineNo: 1 },
      { line: "@@ not-a-header", lineNo: 2 },
    ])
  })

  it("省略 count 的 hunk 头也能解析", () => {
    expect(parseHunkNewStart("@@ -1 +7 @@")).toBe(7)
    expect(parseHunkNewStart("@@ -1,2 +3,4 @@ fn()")).toBe(3)
    expect(parseHunkNewStart("@@ 坏格式 @@")).toBeNull()
  })
})

describe("secretScanParse：文件路径", () => {
  it("diff --git / +++ 的常规与引号路径", () => {
    expect(parseDiffGitPath("diff --git a/src/a.ts b/src/a.ts")).toBe("src/a.ts")
    expect(parseDiffGitPath('diff --git "a/foo bar.txt" "b/foo bar.txt"')).toBe("foo bar.txt")
    expect(parsePlusPath("+++ b/src/a.ts")).toBe("src/a.ts")
    expect(parsePlusPath("+++ /dev/null")).toBe("")
    expect(parsePlusPath('+++ "b/foo bar.txt"')).toBe("foo bar.txt")
  })

  it("二进制文件没有 +++ 也会回调一次文件（供按名规则判定）", () => {
    const { parser, files, binaries, added } = collect()
    parser.feed(HEADER)
    parser.feed("diff --git a/certs/server.p12 b/certs/server.p12")
    parser.feed("index 111..222 100644")
    parser.feed("Binary files a/certs/server.p12 and b/certs/server.p12 differ")

    expect(files).toEqual(["certs/server.p12"])
    expect(binaries).toEqual(["certs/server.p12"])
    expect(added).toEqual([])
  })

  it("GIT binary patch 与 Binary files 不重复回调；新文件重置二进制状态", () => {
    const { parser, files, binaries } = collect()
    parser.feed(HEADER)
    parser.feed("diff --git a/a.bin b/a.bin")
    parser.feed("GIT binary patch")
    parser.feed("literal 12")
    parser.feed("diff --git a/b.txt b/b.txt")
    parser.feed("--- a/b.txt")
    parser.feed("+++ b/b.txt")
    parser.feed("@@ -0,0 +1,1 @@")
    parser.feed("+plain")
    parser.feed("diff --git a/c.bin b/c.bin")
    parser.feed("Binary files a/c.bin and b/c.bin differ")

    expect(files).toEqual(["a.bin", "b.txt", "c.bin"])
    expect(binaries).toEqual(["a.bin", "c.bin"])
  })

  it("删除文件（+++ /dev/null）不回调文件；新提交会重置当前文件", () => {
    const { parser, files } = collect()
    parser.feed(HEADER)
    parser.feed("diff --git a/old.txt b/old.txt")
    parser.feed("--- a/old.txt")
    parser.feed("+++ /dev/null")
    parser.feed("@@ -1,1 +0,0 @@")
    parser.feed("-old")
    parser.feed(HEADER.replace("abc123", "def456"))
    parser.feed("diff --git a/new.txt b/new.txt")
    parser.feed("--- a/new.txt")
    parser.feed("+++ b/new.txt")
    parser.feed("@@ -0,0 +1,1 @@")
    parser.feed("+hello")

    expect(files).toEqual(["new.txt"])
  })
})
