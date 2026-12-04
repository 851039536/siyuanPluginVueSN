// 流式行切分单测（纯函数，无 DOM / 无 git）
import { describe, expect, it } from "vitest"
import { createLineSplitter } from "./lineSplitter"

/** 收集回调出的行 */
function collect() {
  const lines: string[] = []
  return { lines, push: (line: string) => lines.push(line) }
}

describe("createLineSplitter", () => {
  it("按块切行：跨块残行只在收到换行后回调", () => {
    const sink = collect()
    const splitter = createLineSplitter(sink.push)
    splitter.push("aa\nbb")
    expect(sink.lines).toEqual(["aa"])
    splitter.push("cc\ndd\n")
    expect(sink.lines).toEqual(["aa", "bbcc", "dd"])
  })

  it("CRLF 不残留 \\r；块尾 \\r 与下一块 \\n 能拼起来", () => {
    const sink = collect()
    const splitter = createLineSplitter(sink.push)
    splitter.push("aa\r")
    expect(sink.lines).toEqual([])
    splitter.push("\nbb\r\n")
    expect(sink.lines).toEqual(["aa", "bb"])
  })

  it("flush 回调没有换行结尾的残行；空缓冲不产生空行", () => {
    const sink = collect()
    const splitter = createLineSplitter(sink.push)
    splitter.push("tail")
    splitter.flush()
    expect(sink.lines).toEqual(["tail"])

    splitter.flush()
    expect(sink.lines).toEqual(["tail"])
  })

  it("carriageReturn：单独的 \\r 也作为行结束（BFG 原地刷新进度）", () => {
    const sink = collect()
    const splitter = createLineSplitter(sink.push, { carriageReturn: true })
    splitter.push("10%\r50%\r100%\r")
    // 末尾的 \r 可能是被切开的 CRLF，留给下一块；输出结束由 flush 收尾
    expect(sink.lines).toEqual(["10%", "50%"])
    splitter.flush()
    expect(sink.lines).toEqual(["10%", "50%", "100%"])
  })

  it("carriageReturn 关闭时 \\r 不切行（git 文本命令的输出约定）", () => {
    const sink = collect()
    const splitter = createLineSplitter(sink.push)
    splitter.push("a\rb\n")
    expect(sink.lines).toEqual(["a\rb"])
  })

  it("单行超过上限抛错且不留下半截缓冲", () => {
    const sink = collect()
    const splitter = createLineSplitter(sink.push, { maxLineLength: 4 })
    expect(() => splitter.push("12345")).toThrow("输出单行超过 4 字节")
    expect(sink.lines).toEqual([])
    // 抛错后实例仍可继续用（缓冲已清空）
    splitter.push("ok\n")
    expect(sink.lines).toEqual(["ok"])
  })
})
