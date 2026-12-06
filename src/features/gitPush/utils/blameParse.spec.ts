// blame porcelain 解析单测：逐行字段、缩进保留、元数据样内容不误判、CRLF 与空输入。
import { describe, expect, it } from "vitest"
import { parseBlamePorcelain } from "./blameParse"

/** 构造 porcelain 的一行（元数据 + 内容），与 git 真实输出结构一致 */
function lineBlock(hash: string, finalLine: number, text: string, author = "Alice", time = 1700000000): string {
  return [
    `${hash} 1 ${finalLine}`,
    `author ${author}`,
    `author-mail <a@example.com>`,
    `author-time ${time}`,
    `author-tz +0800`,
    `summary subject-${finalLine}`,
    `filename a.txt`,
    `\t${text}`,
  ].join("\n")
}

describe("parseBlamePorcelain", () => {
  it("逐行拆出 hash / 行号 / 作者 / 时间 / 内容", () => {
    const hash = "1".repeat(40)
    const raw = [lineBlock(hash, 1, "const a = 1"), lineBlock(hash, 2, "const b = 2")].join("\n")

    expect(parseBlamePorcelain(raw)).toEqual([
      {
        hash,
        lineNumber: 1,
        author: "Alice",
        date: "2023-11-14T22:13:20.000Z",
        summary: "subject-1",
        text: "const a = 1",
      },
      {
        hash,
        lineNumber: 2,
        author: "Alice",
        date: "2023-11-14T22:13:20.000Z",
        summary: "subject-2",
        text: "const b = 2",
      },
    ])
  })

  it("保留源码行首缩进与制表符", () => {
    const raw = lineBlock("2".repeat(40), 3, "    indented\tvalue")
    expect(parseBlamePorcelain(raw)[0].text).toBe("    indented\tvalue")
  })

  it("内容行长得像元数据也不会被吞掉", () => {
    const raw = lineBlock("3".repeat(40), 1, "author Bob")
    const [line] = parseBlamePorcelain(raw)
    expect(line.text).toBe("author Bob")
    expect(line.author).toBe("Alice")
  })

  it("未提交行（hash 全 0）照常解析", () => {
    const raw = lineBlock("0".repeat(40), 1, "dirty", "Not Committed Yet", 1700000100)
    const [line] = parseBlamePorcelain(raw)
    expect(line.hash).toBe("0".repeat(40))
    expect(line.author).toBe("Not Committed Yet")
    expect(line.date).toBe("2023-11-14T22:15:00.000Z")
  })

  it("CRLF 工作区带回的 \\r 被剥掉", () => {
    const raw = lineBlock("4".repeat(40), 1, "abc").replace("\tabc", "\tabc\r")
    expect(parseBlamePorcelain(raw)[0].text).toBe("abc")
  })

  it("空输入返回空数组", () => {
    expect(parseBlamePorcelain("")).toEqual([])
  })
})
