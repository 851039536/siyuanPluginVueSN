// BFG 运行输出解析单测（纯函数，无 DOM / 无 git）
import { describe, expect, it } from "vitest"
import { createBfgWarningCollector, isBfgNoopLine } from "./bfgOutput"

/** 整段文本喂进流式 collector（生产链路只走 collector，这里只为断言方便） */
function extractBfgWarnings(raw: string, sampleLimit = 3) {
  const collector = createBfgWarningCollector(sampleLimit)
  for (const line of raw.split(/\r?\n/)) collector.feed(line)
  return collector.result()
}

/** 一次真实失败运行的最小样本（Windows 杀软占用临时对象，jgit 报 AccessDenied） */
const FAILED_RUN = [
  "Using repo : C:\\Users\\me\\AppData\\Local\\Temp\\gpclean-x\\mirror.git",
  "Found 63 commits",
  "[scala-execution-context-global-58] ERROR org.eclipse.jgit.internal.storage.file.LooseObjects - C:\\Temp\\mirror.git\\objects\\noz1.tmp -> C:\\Temp\\mirror.git\\objects\\c4\\5414ef",
  "java.nio.file.AccessDeniedException: C:\\Temp\\mirror.git\\objects\\noz1.tmp -> C:\\Temp\\mirror.git\\objects\\c4\\5414ef",
  "\tat java.base/sun.nio.fs.WindowsException.translateToIOException(WindowsException.java:89)",
  "Cleaning commits:       100% (63/63)",
  "BFG run is complete!",
].join("\n")

describe("extractBfgWarnings", () => {
  it("干净运行（只有进度与完成提示）返回 null", () => {
    const raw = [
      "Found 1 blob ids for large blobs - biggest=82569596 smallest=82569596",
      "Found 40 objects to protect",
      "Cleaning commits: 100% (63/63)",
      "BFG run is complete!",
    ].join("\n")
    expect(extractBfgWarnings(raw)).toBeNull()
  })

  it("SLF4J ERROR 行与异常类行都命中，堆栈帧不算", () => {
    const result = extractBfgWarnings(FAILED_RUN)
    expect(result?.count).toBe(2)
    expect(result?.sample).toHaveLength(2)
    expect(result?.sample[0]).toContain("ERROR org.eclipse.jgit")
    expect(result?.sample[1]).toContain("AccessDeniedException")
  })

  it("重复错误行去重，count 反映去重后的条数", () => {
    const line = "[worker-1] ERROR org.eclipse.jgit.internal.storage.file.LooseObjects - boom"
    const result = extractBfgWarnings([line, line, line].join("\n"))
    expect(result?.count).toBe(1)
    expect(result?.sample).toHaveLength(1)
  })

  it("样例只保留前 N 条，count 仍是全量", () => {
    const lines = Array.from({ length: 6 }, (_, i) => `[worker-${i}] ERROR org.eclipse.jgit.X - fail ${i}`)
    const result = extractBfgWarnings(lines.join("\n"), 2)
    expect(result?.count).toBe(6)
    expect(result?.sample).toHaveLength(2)
  })

  it("长行截断到样例上限，避免撑爆悬停提示", () => {
    const longLine = `[w] ERROR org.eclipse.jgit.X - ${"A".repeat(500)}`
    const result = extractBfgWarnings(longLine)
    expect(result?.sample[0]?.length).toBeLessThanOrEqual(241)
    expect(result?.sample[0]?.endsWith("…")).toBe(true)
  })

  it("兼容 CRLF 与空行", () => {
    const raw = "\r\n[w] ERROR org.eclipse.jgit.X - a\r\n\r\njava.io.IOException: b\r\n"
    expect(extractBfgWarnings(raw)?.count).toBe(2)
  })
})

describe("isBfgNoopLine", () => {
  it("识别 BFG 无提交可改写的收尾提示（退出码仍为 0）", () => {
    expect(isBfgNoopLine("BFG aborting: No refs to update - no dirty commits found??")).toBe(true)
    expect(isBfgNoopLine("no dirty commits found")).toBe(true)
  })

  it("正常运行与错误行不算 noop", () => {
    expect(isBfgNoopLine("BFG run is complete!")).toBe(false)
    expect(isBfgNoopLine("[w] ERROR org.eclipse.jgit.X - boom")).toBe(false)
    expect(isBfgNoopLine("")).toBe(false)
  })
})
