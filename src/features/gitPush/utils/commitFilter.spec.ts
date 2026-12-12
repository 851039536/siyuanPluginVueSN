// 提交列表本地搜索匹配回归：信息子串 / ID 前缀 / 大小写 / 空关键字保持原引用
import type { CommitLogEntry } from "../types/storage"
import {
  describe,
  expect,
  it,
} from "vitest"
import {
  filterCommitsByKeyword,
  matchesCommitKeyword,
} from "./commitFilter"

/** 构造一条最小提交（只保留搜索用得到的字段） */
function entry(hash: string, message: string): CommitLogEntry {
  return {
    hash,
    message,
    author: "tester",
    relativeDate: "1 day ago",
    date: "2026-01-01T00:00:00+08:00",
    isMerge: false,
    parents: [],
    refs: [],
  }
}

const ALPHA = entry("3f2a9c1b7e5d4c3a2b1f0e9d8c7b6a5f4e3d2c1b", "feat: alpha 卡片日志")
const BETA = entry("9e8d7c6b5a4f3e2d1c0b9a8f7e6d5c4b3a2f1e0d", "fix(ui): beta 顶部栏")

describe("matchesCommitKeyword", () => {
  it("提交信息子串命中（忽略大小写）", () => {
    expect(matchesCommitKeyword(ALPHA, "ALPHA")).toBe(true)
    expect(matchesCommitKeyword(ALPHA, "日志")).toBe(true)
    expect(matchesCommitKeyword(BETA, "alpha")).toBe(false)
  })

  it("提交 ID 前缀命中（忽略大小写）", () => {
    expect(matchesCommitKeyword(ALPHA, "3f2a9c1")).toBe(true)
    expect(matchesCommitKeyword(ALPHA, "3F2A9C1")).toBe(true)
    expect(matchesCommitKeyword(ALPHA, "3f2a9c1b7e5d4c3a2b1f0e9d8c7b6a5f4e3d2c1b")).toBe(true)
    // 只匹配前缀：中间/结尾片段不算命中（git 的短 hash 也是前缀语义）
    expect(matchesCommitKeyword(ALPHA, "9c1b7e5d")).toBe(false)
    expect(matchesCommitKeyword(BETA, "3f2a9c1")).toBe(false)
  })

  it("关键字前后空白被裁掉", () => {
    expect(matchesCommitKeyword(ALPHA, "  3f2a9c1  ")).toBe(true)
  })

  it("空关键字视为命中（过滤器会直接短路）", () => {
    expect(matchesCommitKeyword(ALPHA, "")).toBe(true)
    expect(matchesCommitKeyword(ALPHA, "   ")).toBe(true)
  })
})

describe("filterCommitsByKeyword", () => {
  it("按信息或 ID 过滤", () => {
    const all = [ALPHA, BETA]
    expect(filterCommitsByKeyword(all, "beta").map((e) => e.hash)).toEqual([BETA.hash])
    expect(filterCommitsByKeyword(all, "9e8d7c6").map((e) => e.hash)).toEqual([BETA.hash])
    expect(filterCommitsByKeyword(all, "3f2a")).toHaveLength(1)
  })

  it("空关键字返回**同一个数组引用**（避免分页被误判为换了结果集而回到第一页）", () => {
    const all = [ALPHA, BETA]
    expect(filterCommitsByKeyword(all, "")).toBe(all)
    expect(filterCommitsByKeyword(all, "  ")).toBe(all)
  })

  it("无命中的关键字返回空数组", () => {
    expect(filterCommitsByKeyword([ALPHA, BETA], "zzz")).toEqual([])
  })
})
