// 仓库清理共享常量单测（阈值档位 / 步骤定义 / 下拉补值 / 按名删除取名字）
import { describe, expect, it } from "vitest"
import { REPO_CLEAN_STEPS, REPO_CLEAN_THRESHOLD_MB, blobDeleteGlob, blobDeleteGlobs, blobDeleteGlobReason, thresholdOptionsOf } from "./repoClean"

describe("仓库清理常量", () => {
  it("阈值档位递增且无重复", () => {
    const values = [...REPO_CLEAN_THRESHOLD_MB]
    expect(values).toEqual([...values].sort((a, b) => a - b))
    expect(new Set(values).size).toBe(values.length)
    expect(values.every((v) => v > 0)).toBe(true)
  })

  it("五步工作流 key 唯一、labelKey 非空、顺序与执行流程一致", () => {
    expect(REPO_CLEAN_STEPS.map((s) => s.key)).toEqual(["backup", "mirror", "bfg", "gc", "sync"])
    expect(new Set(REPO_CLEAN_STEPS.map((s) => s.key)).size).toBe(REPO_CLEAN_STEPS.length)
    expect(REPO_CLEAN_STEPS.every((s) => s.labelKey.startsWith("bfgStep"))).toBe(true)
  })

  it("thresholdOptionsOf：档位内原样返回，档位外补进当前值并保持升序", () => {
    expect(thresholdOptionsOf(10)).toEqual([1, 5, 10, 50, 100])
    expect(thresholdOptionsOf(7)).toEqual([1, 5, 7, 10, 50, 100])
    expect(thresholdOptionsOf(0)).toEqual([0, 1, 5, 10, 50, 100])
  })

  it("blobDeleteGlob：取文件名，路径分隔符恒为 /", () => {
    expect(blobDeleteGlob("assets/video/demo.mp4")).toBe("demo.mp4")
    expect(blobDeleteGlob("demo.mp4")).toBe("demo.mp4")
    // 文件名含 { } 或逗号会破坏 BFG 花括号合并语法 → 不可用于批量清理
    expect(blobDeleteGlob("a/b/x{y}.bin")).toBeNull()
    expect(blobDeleteGlob("a/b,c.bin")).toBeNull()
    expect(blobDeleteGlob("")).toBeNull()
  })

  it("blobDeleteGlob：glob 元字符与全角逗号也必须拒绝（否则 BFG 会按通配符误删/漏删）", () => {
    expect(blobDeleteGlob("a/b[x].bin")).toBeNull()
    expect(blobDeleteGlob("a/b*.bin")).toBeNull()
    expect(blobDeleteGlob("a/b?.bin")).toBeNull()
    expect(blobDeleteGlob("a/b\\c.bin")).toBeNull()
    expect(blobDeleteGlob("a/b，c.bin")).toBeNull()
    expect(blobDeleteGlobReason("a/b[x].bin")).toBe("glob-meta")
    expect(blobDeleteGlobReason("a/b，c.bin")).toBe("separator")
    expect(blobDeleteGlobReason("a/demo.bin")).toBeNull()
  })

  it("blobDeleteGlobs：按文件名去重保序，并保留被拒绝的路径", () => {
    const { globs, rejected } = blobDeleteGlobs([
      "x/a.bin",
      "y/a.bin",
      "x/b{1}.bin",
      "x/c.bin",
    ])
    expect(globs).toEqual(["a.bin", "c.bin"])
    expect(rejected).toEqual(["x/b{1}.bin"])
  })
})
