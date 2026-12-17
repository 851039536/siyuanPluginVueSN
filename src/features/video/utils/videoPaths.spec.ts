import { describe, expect, it } from "vitest"
import {
  buildUniqueFileName,
  isPathInside,
  isSamePath,
  resolveContainedPath,
  VIDEO_EXTENSIONS,
  validateFileName,
} from "./videoPaths"

describe("videoPaths.validateFileName", () => {
  it("接受中文、空格、引号和 shell 元字符组成的单一文件名", () => {
    for (const name of ["旅行 vlog (1).mp4", "a&b;c'$(x).mkv", "演示.MOV"]) {
      const result = validateFileName(name, VIDEO_EXTENSIONS)
      expect(result.ok).toBe(true)
      expect(result.fileName).toBe(name)
    }
  })

  it.each([
    "",
    "../escape.mp4",
    "sub/dir.mp4",
    "sub\\dir.mp4",
    "C:\\video.mp4",
    ".hidden.mp4",
    "CON.mp4",
    "file.exe",
    "no-extension",
  ])("拒绝危险或不合法的文件名：%s", (name) => {
    expect(validateFileName(name, VIDEO_EXTENSIONS).ok).toBe(false)
  })

  it("裁剪首尾空格后再校验，返回值才是最终文件名", () => {
    const result = validateFileName("  safe.mp4  ", VIDEO_EXTENSIONS)
    expect(result.ok).toBe(true)
    expect(result.fileName).toBe("safe.mp4")
  })
})

describe("videoPaths containment", () => {
  const root = "C:/workspace/data/video"

  it("拒绝目录穿越与绝对路径", () => {
    expect(resolveContainedPath(root, "../secret.mp4")).toBeNull()
    expect(resolveContainedPath(root, "folder/../../secret.mp4")).toBeNull()
    expect(resolveContainedPath(root, "D:/secret.mp4")).toBeNull()
    expect(resolveContainedPath(root, "/etc/passwd")).toBeNull()
  })

  it("允许分类目录内的相对路径", () => {
    expect(resolveContainedPath(root, "行程/第一天/day 1.mp4")).toBe(
      "C:/workspace/data/video/行程/第一天/day 1.mp4",
    )
  })

  it("按 Windows 大小写不敏感比较包含关系与同一路径", () => {
    expect(isPathInside("C:\\work\\data\\video", "c:/work/data/video/a.mp4")).toBe(true)
    expect(isPathInside("C:/work/data/video", "C:/work/data/video2/a.mp4")).toBe(false)
    expect(isSamePath("C:/A/a.mp4", "c:\\a\\A.MP4")).toBe(true)
  })
})

describe("buildUniqueFileName", () => {
  it("碰撞时在扩展名前追加序号", () => {
    const existing = new Set(["merged.mp4", "merged (1).mp4"])
    const name = buildUniqueFileName("merged.mp4", (candidate) => existing.has(candidate))
    expect(name).toBe("merged (2).mp4")
  })

  it("达到尝试上限时返回 null 而不是覆盖", () => {
    expect(buildUniqueFileName("a.mp4", () => true, 3)).toBeNull()
  })
})
