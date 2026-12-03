// src/features/s3Backup/modules/watchPaths.spec.ts — fs.watch 路径判定纯函数单元测试
import { describe, expect, it } from "vitest"
import {
  hasSkippedSegment,
  isSafeRelativePath,
  normalizeWatchPath,
} from "./watchPaths"

const SKIP_DIRS = new Set(["temp", ".recycle", "filesys_status_check"])

describe("normalizeWatchPath", () => {
  it("保留正常相对路径，反斜杠统一为斜杠", () => {
    expect(normalizeWatchPath("storage/petal/a.sy")).toBe("storage/petal/a.sy")
    expect(normalizeWatchPath("storage\\petal\\a.sy")).toBe("storage/petal/a.sy")
  })

  it("去掉首尾斜杠（避免拼出 data//x 或 data/x/）", () => {
    expect(normalizeWatchPath("/assets/2026/a.png")).toBe("assets/2026/a.png")
    expect(normalizeWatchPath("assets/2026/a.png/")).toBe("assets/2026/a.png")
  })

  it("Buffer 与 Uint8Array 按 UTF-8 解码", () => {
    expect(normalizeWatchPath(Buffer.from("assets/图片.png"))).toBe("assets/图片.png")
    expect(normalizeWatchPath(new Uint8Array(Buffer.from("a.sy")))).toBe("a.sy")
  })

  it("空串 / 纯斜杠 / null / 非字符串形态返回 null（整目录事件无具体文件）", () => {
    expect(normalizeWatchPath("")).toBeNull()
    expect(normalizeWatchPath("///")).toBeNull()
    expect(normalizeWatchPath(null)).toBeNull()
    expect(normalizeWatchPath(undefined)).toBeNull()
    expect(normalizeWatchPath(42)).toBeNull()
  })
})

describe("hasSkippedSegment", () => {
  it("命中任一层次的跳过目录", () => {
    expect(hasSkippedSegment("temp/a.sy", SKIP_DIRS)).toBe(true)
    expect(hasSkippedSegment("storage/temp/a.sy", SKIP_DIRS)).toBe(true)
    expect(hasSkippedSegment(".recycle/2026/a.sy", SKIP_DIRS)).toBe(true)
    expect(hasSkippedSegment("filesys_status_check/check_consistency", SKIP_DIRS)).toBe(true)
  })

  it("仅前缀相似不算命中（tempfile 不是 temp 目录）", () => {
    expect(hasSkippedSegment("tempfile/a.sy", SKIP_DIRS)).toBe(false)
    expect(hasSkippedSegment("assets/a.sy", SKIP_DIRS)).toBe(false)
  })
})

describe("isSafeRelativePath", () => {
  it("接受 data/ 下的普通相对路径（含中文与空格）", () => {
    expect(isSafeRelativePath("storage/petal/x.sy")).toBe(true)
    expect(isSafeRelativePath("assets/图片 1.png")).toBe(true)
    expect(isSafeRelativePath("assets\\a.png")).toBe(true)
  })

  it("拒绝 .. / 绝对路径 / 盘符 / 空路径 / 空分段", () => {
    expect(isSafeRelativePath("../secret.txt")).toBe(false)
    expect(isSafeRelativePath("assets/../../secret.txt")).toBe(false)
    expect(isSafeRelativePath("/etc/passwd")).toBe(false)
    expect(isSafeRelativePath("C:/Windows/win.ini")).toBe(false)
    expect(isSafeRelativePath("c:evil")).toBe(false)
    expect(isSafeRelativePath("")).toBe(false)
    expect(isSafeRelativePath("assets//a.png")).toBe(false)
  })
})
