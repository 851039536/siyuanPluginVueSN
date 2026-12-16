import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { describe, expect, it } from "vitest"
import { resolveOutputFileLink, splitOutputLinks } from "./outputLinks"

describe("splitOutputLinks —— URL 与文件位置识别", () => {
  it("保留 http(s) URL，不把其中的端口/路径再识别成文件", () => {
    const segs = splitOutputLinks("open http://localhost:3000/src/app.ts:12 for details")
    expect(segs).toEqual([
      { kind: "text", text: "open " },
      { kind: "url", text: "http://localhost:3000/src/app.ts:12", url: "http://localhost:3000/src/app.ts:12" },
      { kind: "text", text: " for details" },
    ])
  })

  it("识别常见 file:line:column 与括号形式", () => {
    const segs = splitOutputLinks(
      "error src/app.ts:12:5: oops\nsee src/other.ts(3, 4): bad\nat fn (lib/util.ts:7:2)",
    )
    const files = segs.filter((s) => s.kind === "file")
    expect(files).toEqual([
      { kind: "file", text: "src/app.ts:12:5", path: "src/app.ts", line: 12, column: 5 },
      { kind: "file", text: "src/other.ts(3, 4)", path: "src/other.ts", line: 3, column: 4 },
      { kind: "file", text: "lib/util.ts:7:2", path: "lib/util.ts", line: 7, column: 2 },
    ])
  })

  it("支持 Windows 绝对路径（含空格）与 MSBuild 错误格式", () => {
    const segs = splitOutputLinks("C:\\My Project\\src\\app.cs(12,5): error CS0001")
    expect(segs.filter((s) => s.kind === "file")).toEqual([
      {
        kind: "file",
        text: "C:\\My Project\\src\\app.cs(12,5)",
        path: "C:\\My Project\\src\\app.cs",
        line: 12,
        column: 5,
      },
    ])
    const colon = splitOutputLinks("C:\\My Project\\src\\app.ts:8")
    expect(colon.filter((s) => s.kind === "file")).toEqual([
      {
        kind: "file",
        text: "C:\\My Project\\src\\app.ts:8",
        path: "C:\\My Project\\src\\app.ts",
        line: 8,
        column: 0,
      },
    ])
  })

  it("支持带引号且含空格的路径", () => {
    const segs = splitOutputLinks('at "src/my file.ts":9:2 and \'lib/a b.ts\':4')
    expect(segs.filter((s) => s.kind === "file")).toEqual([
      { kind: "file", text: '"src/my file.ts":9:2', path: "src/my file.ts", line: 9, column: 2 },
      { kind: "file", text: "'lib/a b.ts':4", path: "lib/a b.ts", line: 4, column: 0 },
    ])
  })

  it("不把 node:fs、时间（12:34）或版本号识别成文件", () => {
    const segs = splitOutputLinks("node:fs 12:34 v1.2.3:4 localhost:3000")
    expect(segs).toEqual([{ kind: "text", text: "node:fs 12:34 v1.2.3:4 localhost:3000" }])
  })

  it("保留路径前后的原始文本与标点", () => {
    const segs = splitOutputLinks("[err] src/a.ts:1, next")
    expect(segs.map((s) => s.text).join("")).toBe("[err] src/a.ts:1, next")
    expect(segs[0]).toEqual({ kind: "text", text: "[err] " })
    expect(segs[1]).toEqual({ kind: "file", text: "src/a.ts:1", path: "src/a.ts", line: 1, column: 0 })
    expect(segs[2]).toEqual({ kind: "text", text: ", next" })
  })
})

describe("resolveOutputFileLink —— 项目内相对路径", () => {
  const root = resolve(tmpdir(), "gitdesk-output-links")

  it("解析相对路径、./ 与项目内绝对路径", () => {
    expect(resolveOutputFileLink(root, "src/app.ts")).toBe("src/app.ts")
    expect(resolveOutputFileLink(root, "./src/app.ts")).toBe("src/app.ts")
    expect(resolveOutputFileLink(root, join(root, "src", "app.ts"))).toBe("src/app.ts")
    expect(resolveOutputFileLink(root, "src\\nested\\app.ts")).toBe("src/nested/app.ts")
  })

  it("拒绝 .. 越界、项目外绝对路径与空路径", () => {
    expect(resolveOutputFileLink(root, "../outside.ts")).toBeNull()
    expect(resolveOutputFileLink(root, resolve(root, "..", "outside.ts"))).toBeNull()
    expect(resolveOutputFileLink(root, "")).toBeNull()
    expect(resolveOutputFileLink(root, "src/")).toBeNull()
  })
})
