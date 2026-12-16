import { describe, expect, it } from "vitest"
import {
  collectSearchMatches,
  compileSearchPattern,
  locateLineRange,
  type WorkspaceSearchOptions,
} from "./workspaceSearch"

const DEFAULTS: WorkspaceSearchOptions = {
  caseSensitive: false,
  wholeWord: false,
  regex: false,
}

function compiled(query: string, overrides: Partial<WorkspaceSearchOptions> = {}): RegExp {
  const result = compileSearchPattern(query, { ...DEFAULTS, ...overrides })
  if (!result.ok) throw new Error(`pattern compile failed: ${result.error}`)
  return result.pattern
}

function matches(content: string, query: string, overrides: Partial<WorkspaceSearchOptions> = {}) {
  return collectSearchMatches(content, compiled(query, overrides), {
    wholeWord: overrides.wholeWord ?? false,
  })
}

describe("compileSearchPattern", () => {
  it("字面量模式把正则元字符转义", () => {
    const result = matches("a.b axb", "a.b")
    expect(result.matches).toHaveLength(1)
    expect(result.matches[0]!.snippet).toBe("a.b axb")
    expect(result.matches[0]!.start).toBe(0)
  })

  it("默认忽略大小写，可开启区分大小写", () => {
    expect(matches("foo Foo", "Foo").matches).toHaveLength(2)
    expect(matches("foo Foo", "Foo", { caseSensitive: true }).matches).toHaveLength(1)
  })

  it("正则模式生效，非法正则返回可读错误", () => {
    const regex = matches("a12 a3", "a\\d+", { regex: true })
    expect(regex.matches.map(m => m.column)).toEqual([1, 5])
    const bad = compileSearchPattern("(", { ...DEFAULTS, regex: true })
    expect(bad.ok).toBe(false)
    if (!bad.ok) expect(bad.error.length).toBeGreaterThan(0)
  })
})

describe("collectSearchMatches", () => {
  it("按行记录行号 / 列号 / 片段位置（含 CRLF 与中文）", () => {
    const result = matches("第一行\r\n你好 cat 世界\r\n第三行", "cat")
    expect(result.matches).toEqual([{
      line: 2,
      column: 4,
      snippet: "你好 cat 世界",
      start: 3,
      length: 3,
    }])
  })

  it("同一行多个命中分别列出", () => {
    const result = matches("cat cat", "cat")
    expect(result.matches.map(m => m.column)).toEqual([1, 5])
  })

  it("全词模式只收边界命中的词", () => {
    const result = matches("cat scatter cat_ cat.", "cat", { wholeWord: true })
    expect(result.matches.map(m => m.column)).toEqual([1, 18])
  })

  it("长行只保留命中附近并带省略号，start/length 仍指向命中", () => {
    const prefix = "x".repeat(500)
    const suffix = "y".repeat(500)
    const line = `${prefix}needle${suffix}`
    const result = matches(line, "needle")
    expect(result.matches).toHaveLength(1)
    const hit = result.matches[0]!
    expect(hit.snippet.startsWith("…")).toBe(true)
    expect(hit.snippet.endsWith("…")).toBe(true)
    expect(hit.snippet.slice(hit.start, hit.start + hit.length)).toBe("needle")
    expect(hit.column).toBe(501)
  })

  it("命中比展示片段还长时裁短展示长度但不影响定位", () => {
    const line = "z".repeat(400)
    const result = matches(line, "z+", { regex: true })
    expect(result.matches).toHaveLength(1)
    const hit = result.matches[0]!
    expect(hit.start).toBe(0)
    expect(hit.length).toBeLessThanOrEqual(200)
    expect(hit.snippet.slice(hit.start, hit.start + hit.length)).toBe("z".repeat(hit.length))
  })

  it("达到单文件上限时截断并标记 truncated", () => {
    const result = collectSearchMatches("x x x x x", compiled("x"), { wholeWord: false }, 3)
    expect(result.matches).toHaveLength(3)
    expect(result.truncated).toBe(true)
  })

  it("跳过零长度匹配且不会死循环", () => {
    expect(matches("abc", "^", { regex: true }).matches).toEqual([])
    expect(matches("abc", "z*", { regex: true }).matches).toEqual([])
  })

  it("空内容与无命中返回空结果", () => {
    expect(collectSearchMatches("", compiled("x"), { wholeWord: false })).toEqual({ matches: [], truncated: false })
    expect(matches("abc", "needle").matches).toEqual([])
  })
})

describe("locateLineRange", () => {
  it("按行号取区间（含末行与空行）", () => {
    expect(locateLineRange("a\nbb\nccc", 1)).toEqual({ start: 0, end: 1 })
    expect(locateLineRange("a\nbb\nccc", 2)).toEqual({ start: 2, end: 4 })
    expect(locateLineRange("a\nbb\nccc", 3)).toEqual({ start: 5, end: 8 })
    expect(locateLineRange("a\n\nccc", 2)).toEqual({ start: 2, end: 2 })
  })

  it("CRLF 行尾不把 \\r 算进高亮范围", () => {
    expect(locateLineRange("a\r\nbb\r\n", 2)).toEqual({ start: 3, end: 5 })
  })

  it("越界与空文本返回 null", () => {
    expect(locateLineRange("a\nb", 0)).toBeNull()
    expect(locateLineRange("a\nb", 4)).toBeNull()
    expect(locateLineRange("", 1)).toBeNull()
  })
})
