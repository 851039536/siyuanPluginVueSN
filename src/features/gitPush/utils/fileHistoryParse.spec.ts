// 文件历史解析单测：重命名前旧路径、状态行缺失时的回退、CRLF 与空输入。
import { describe, expect, it } from "vitest"
import { parseFileHistory } from "./fileHistoryParse"

/** 固定时间，避免模板里出现 `\0` 紧跟数字被当成八进制转义 */
const DATE = "2026-12-06T10:00:00+08:00"

/** 构造一条提交记录（0x01 开头 + 头字段，后接空行与状态行） */
function record(hash: string, subject: string, status: string[]): string {
  return [
    `\x01${hash}\0${subject}\0Alice\0${DATE}`,
    "",
    ...status,
  ].join("\n")
}

describe("parseFileHistory", () => {
  it("逐条拆出提交字段与该提交中的文件路径", () => {
    const raw = [
      record("h1", "fix: edit", ["M\tb.txt"]),
      record("h2", "refactor: rename", ["R100\ta.txt\tb.txt"]),
      record("h3", "chore: add", ["A\ta.txt"]),
    ].join("\n")

    expect(parseFileHistory(raw)).toEqual([
      { hash: "h1", subject: "fix: edit", author: "Alice", date: "2026-12-06T10:00:00+08:00", path: "b.txt" },
      { hash: "h2", subject: "refactor: rename", author: "Alice", date: "2026-12-06T10:00:00+08:00", path: "b.txt" },
      // 改名前的提交使用旧路径，供 `git show <hash> -- a.txt` 取补丁
      { hash: "h3", subject: "chore: add", author: "Alice", date: "2026-12-06T10:00:00+08:00", path: "a.txt" },
    ])
  })

  it("状态行缺失时沿用更新的路径（merge 提交不展示文件差异）", () => {
    const raw = [
      record("h1", "fix: edit", ["M\tb.txt"]),
      record("h2", "merge", []),
    ].join("\n")

    expect(parseFileHistory(raw, "fallback.txt")[1].path).toBe("b.txt")
  })

  it("完全没有状态行时回退到调用方传入的路径", () => {
    const raw = record("h1", "empty status", [])
    expect(parseFileHistory(raw, "src/a.ts")[0].path).toBe("src/a.ts")
  })

  it("CRLF 与空输入", () => {
    const raw = `${record("h1", "fix", ["M\ta.txt"])}\r\n`
    expect(parseFileHistory(raw)[0].path).toBe("a.txt")
    expect(parseFileHistory("")).toEqual([])
  })
})
