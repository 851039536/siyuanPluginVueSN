// 扫描导入多路径纯函数单测
import { describe, expect, it } from "vitest"
import { normalizeScanDirs, resolveSavedScanDirs } from "./scanImport"

describe("normalizeScanDirs", () => {
  it("trim、跳过空行，按规范化路径去重并保留首次出现的顺序", () => {
    expect(normalizeScanDirs([
      "  C:\\work\\repo-a  ",
      "",
      "   ",
      "c:/work/repo-a/",
      "D:\\work\\repo-b",
      "D:\\work\\repo-b\\",
    ])).toEqual(["C:\\work\\repo-a", "D:\\work\\repo-b"])
  })

  it("全是空行/空数组时返回空列表", () => {
    expect(normalizeScanDirs(["", "  "])).toEqual([])
    expect(normalizeScanDirs([])).toEqual([])
  })
})

describe("resolveSavedScanDirs", () => {
  it("新版多路径槽优先，为空时才回退旧版单路径", () => {
    expect(resolveSavedScanDirs(["C:\\new-a", "C:\\new-b"], "C:\\legacy")).toEqual([
      "C:\\new-a",
      "C:\\new-b",
    ])
    expect(resolveSavedScanDirs([], " C:\\legacy ")).toEqual(["C:\\legacy"])
    expect(resolveSavedScanDirs(["", "  "], "C:\\legacy")).toEqual(["C:\\legacy"])
    expect(resolveSavedScanDirs([], "")).toEqual([])
  })
})
