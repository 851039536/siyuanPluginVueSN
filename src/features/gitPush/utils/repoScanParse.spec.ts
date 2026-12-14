// 仓库体检输出解析单测（纯函数，无 DOM / 无 git）
import { describe, expect, it } from "vitest"
import {
  BlobCandidates,
  parseBatchCheckLine,
  parseCountObjects,
  parseHumanSizeToBytes,
  parseLsTreeLine,
  parseRevListObjectLine,
} from "./repoScanParse"

describe("parseHumanSizeToBytes", () => {
  it("解析 git count-objects -vH 的 MiB/KiB 口径（1024 进制）", () => {
    expect(parseHumanSizeToBytes("12.50 MiB")).toBe(12.5 * 1024 * 1024)
    expect(parseHumanSizeToBytes("1.2 MB")).toBe(Math.round(1.2 * 1024 * 1024))
    expect(parseHumanSizeToBytes("512 KiB")).toBe(512 * 1024)
    expect(parseHumanSizeToBytes("0 bytes")).toBe(0)
  })

  it("无单位/无法解析时安全返回 0（count-objects 的输出必定带单位）", () => {
    expect(parseHumanSizeToBytes("3")).toBe(0)
    expect(parseHumanSizeToBytes("garbage")).toBe(0)
  })
})

describe("parseCountObjects", () => {
  it("packSize 取 size-pack，looseSize 取 size，objectCount = count + in-pack", () => {
    const raw = [
      "count: 1498",
      "size: 4.88 MiB",
      "in-pack: 2029",
      "packs: 4",
      "size-pack: 3.61 MiB",
      "prune-packable: 36",
      "garbage: 0",
      "size-garbage: 0 bytes",
    ].join("\n")
    const result = parseCountObjects(raw)
    expect(result.objectCount).toBe(1498 + 2029)
    expect(result.packSize).toBe(Math.round(3.61 * 1024 * 1024))
    expect(result.looseSize).toBe(Math.round(4.88 * 1024 * 1024))
  })

  it("空输出返回全 0", () => {
    expect(parseCountObjects("")).toEqual({ packSize: 0, looseSize: 0, objectCount: 0 })
  })

  it("解析 git count-objects -v 的 KiB 整数输出（×1024 转字节）", () => {
    const raw = [
      "count: 10",
      "size: 1",
      "in-pack: 20",
      "packs: 1",
      "size-pack: 2",
      "prune-packable: 0",
      "garbage: 0",
      "size-garbage: 0",
    ].join("\n")
    expect(parseCountObjects(raw)).toEqual({ packSize: 2 * 1024, looseSize: 1024, objectCount: 30 })
  })
})

describe("parseBatchCheckLine", () => {
  it("blob 行给出 hash/type/size", () => {
    expect(parseBatchCheckLine("a".repeat(40) + " blob 12345")).toEqual({
      hash: "a".repeat(40),
      type: "blob",
      size: 12345,
    })
  })

  it("missing 行没有 size（NaN），交给调用方按 type 过滤", () => {
    const parsed = parseBatchCheckLine(`${"b".repeat(40)} missing`)
    expect(parsed?.type).toBe("missing")
    expect(Number.isNaN(parsed?.size)).toBe(true)
  })

  it("空行返回 null", () => {
    expect(parseBatchCheckLine("")).toBeNull()
  })
})

describe("parseRevListObjectLine", () => {
  it("blob 行的路径可含空格（只按第一个空格切）", () => {
    expect(parseRevListObjectLine(`${"c".repeat(40)} docs/a b c.bin`)).toEqual({
      hash: "c".repeat(40),
      path: "docs/a b c.bin",
    })
  })

  it("树对象行没有路径", () => {
    expect(parseRevListObjectLine("d".repeat(40))).toEqual({ hash: "d".repeat(40), path: "" })
  })
})

describe("parseLsTreeLine", () => {
  it("解析 mode/type/hash/size/path（path 含空格）", () => {
    expect(parseLsTreeLine(`100644 blob ${"e".repeat(40)} 2048\tdocs/a b.bin`)).toEqual({
      type: "blob",
      hash: "e".repeat(40),
      size: 2048,
      path: "docs/a b.bin",
    })
  })

  it("子模块/树的 size 为 - → NaN；无 tab 行返回 null", () => {
    expect(Number.isNaN(parseLsTreeLine("160000 commit " + "f".repeat(40) + " -\tsub")?.size)).toBe(true)
    expect(parseLsTreeLine("not-a-tree-line")).toBeNull()
  })
})

describe("BlobCandidates", () => {
  it("超阈值条目全收，Top K 只留体积最大的（K = 8N，允许 ≤2K 的松弛）", () => {
    const candidates = new BlobCandidates(2, 100) // K = 16
    // 200 个递增体积，全都不超阈值(100)，只保留最大的一批
    for (let i = 1; i <= 200; i++) candidates.add(`h${i}`, i)
    // 裁剪按 2K 触发，故最终条数在 [K, 2K] 之间
    expect(candidates.topCount).toBeGreaterThanOrEqual(16)
    expect(candidates.topCount).toBeLessThanOrEqual(32)
    expect(candidates.sizeOf("h200")).toBe(200)
    // 小体积早被淘汰
    expect(candidates.sizeOf("h1")).toBeUndefined()
    expect(candidates.sizeOf("h180")).toBeDefined()
  })

  it("超阈值条目永不裁剪（即使不是最大的）", () => {
    const candidates = new BlobCandidates(1, 100)
    for (let i = 1; i <= 100; i++) candidates.add(`big${i}`, 1000 + i)
    candidates.add("huge", 5_000_000)
    expect(candidates.isOversized("huge")).toBe(true)
    expect(candidates.sizeOf("huge")).toBe(5_000_000)
    // 超阈值全部保留
    expect(candidates.oversizedCount).toBe(101)
  })

  it("sizeOf 对非候选返回 undefined（0 字节 blob 也视为候选，靠 undefined 区分）", () => {
    const candidates = new BlobCandidates(1, 100)
    candidates.add("zero", 0)
    expect(candidates.sizeOf("zero")).toBe(0)
    expect(candidates.sizeOf("absent")).toBeUndefined()
  })

  it("同一 hash 重复 add 不重复计数", () => {
    const candidates = new BlobCandidates(1, 100)
    candidates.add("a", 10)
    candidates.add("a", 12)
    expect(candidates.sizeOf("a")).toBe(10)
    expect(candidates.entries().size).toBe(1)
  })
})
