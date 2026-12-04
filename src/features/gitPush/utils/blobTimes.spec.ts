// 大文件时间轴解析单测（纯函数，无 DOM / 无 git）
import { describe, expect, it } from "vitest"
import { createBlobTimeParser, parseBlobTimes } from "./blobTimes"
import { createLineSplitter } from "./lineSplitter"

/** 构造一段 git log --raw 输出：提交头 + raw diff 行 */
function commit(epoch: number, ...diffLines: string[]): string {
  return [String(epoch), "", ...diffLines].join("\n")
}

/** 构造 raw diff 行（H = 目标 hash，可被单个字符替换以造不同 blob） */
function rawLine(newHash: string, path = "docs/big.bin", status = "M"): string {
  return `:100644 100644 ${"a".repeat(40)} ${newHash} ${status}\t${path}`
}

const BLOB = "1".repeat(40)
const OTHER = "2".repeat(40)

describe("parseBlobTimes", () => {
  it("统计首次/最后引入时间与提交数", () => {
    const raw = [
      commit(1700000000, rawLine(OTHER)),
      commit(1700001000, rawLine(BLOB)),
      commit(1700002000, rawLine(BLOB)),
    ].join("\n")
    const result = parseBlobTimes(raw, new Set([BLOB]))
    expect(result.get(BLOB)).toEqual({ firstEpoch: 1700001000, lastEpoch: 1700002000, count: 2 })
  })

  it("只保留关心的 hash，其余 blob 不入表", () => {
    const raw = commit(1700000000, rawLine(OTHER), rawLine(BLOB))
    const result = parseBlobTimes(raw, new Set([BLOB]))
    expect(result.has(OTHER)).toBe(false)
    expect(result.size).toBe(1)
  })

  it("同一提交内同内容多路径只计一次（避免提交数虚高）", () => {
    const raw = commit(1700000000, rawLine(BLOB, "a.bin"), rawLine(BLOB, "b.bin"))
    expect(parseBlobTimes(raw, new Set([BLOB])).get(BLOB)?.count).toBe(1)
  })

  it("删除行（new-side 全 0 hash）不计入", () => {
    const raw = commit(1700000000, rawLine("0".repeat(40), "docs/big.bin", "D"))
    expect(parseBlobTimes(raw, new Set([BLOB])).size).toBe(0)
  })

  it("提交头之前/缺失时的 diff 行不产生时间（无从判定日期）", () => {
    const raw = [rawLine(BLOB), commit(1700001000, rawLine(BLOB))].join("\n")
    // 第二段仍有效：首次=2000（首行无提交头被忽略）
    expect(parseBlobTimes(raw, new Set([BLOB])).get(BLOB)).toEqual({ firstEpoch: 1700001000, lastEpoch: 1700001000, count: 1 })
  })

  it("兼容 CRLF 与空行", () => {
    const raw = [String(1700003000), "", rawLine(BLOB), ""].join("\r\n")
    expect(parseBlobTimes(raw, new Set([BLOB])).get(BLOB)?.count).toBe(1)
  })

  it("流式 feed（经行切分器按块投递）与整段解析结果一致", () => {
    const raw = [
      commit(1700000000, rawLine(OTHER)),
      commit(1700001000, rawLine(BLOB, "docs/中文 🚀.bin")),
      commit(1700002000, rawLine(BLOB)),
    ].join("\n")

    const parser = createBlobTimeParser(new Set([BLOB]))
    const splitter = createLineSplitter(parser.feed)
    // 故意按 5 字符切块：行、多字节字符都可能跨块
    for (let i = 0; i < raw.length; i += 5) splitter.push(raw.slice(i, i + 5))
    splitter.flush()

    expect(parser.result()).toEqual(parseBlobTimes(raw, new Set([BLOB])))
  })
})
