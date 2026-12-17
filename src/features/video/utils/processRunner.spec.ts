import { describe, expect, it, vi } from "vitest"

vi.mock("@/utils/nodeModules", async () => {
  const childProcess = await import("node:child_process")
  const os = await import("node:os")
  const util = await import("node:util")
  return {
    getNodeProcessModules: () => ({
      child_process: childProcess,
      os,
      util,
    }),
  }
})

import { probeExecutable, runProcess } from "./processRunner"

describe("processRunner", () => {
  it("参数数组原样传递，shell 元字符不会被解释", async () => {
    const marker = "a&b; echo injected $(echo nope) `x` | more"
    const script = "process.stdout.write(JSON.stringify(process.argv.slice(1)))"
    const lines: string[] = []
    const result = await runProcess(process.execPath, ["-e", script, marker], {
      onStdoutLine: (line) => lines.push(line),
    })
    expect(result.success).toBe(true)
    expect(result.code).toBe(0)
    expect(JSON.parse(result.stdout)).toEqual([marker])
    expect(lines).toEqual([result.stdout])
  })

  it("按行回调并保留跨块的多字节字符", async () => {
    const script = "process.stdout.write('第一行\\n第二' + '行\\n'); process.stderr.write('诊断\\n')"
    const stdout: string[] = []
    const stderr: string[] = []
    const result = await runProcess(process.execPath, ["-e", script], {
      onStdoutLine: (line) => stdout.push(line),
      onStderrLine: (line) => stderr.push(line),
    })
    expect(result.success).toBe(true)
    expect(stdout).toEqual(["第一行", "第二行"])
    expect(stderr).toEqual(["诊断"])
  })

  it("非零退出只结算为失败并带出 stderr 摘要", async () => {
    const result = await runProcess(process.execPath, [
      "-e",
      "process.stderr.write('bad input\\n'); process.exit(3)",
    ])
    expect(result.success).toBe(false)
    expect(result.code).toBe(3)
    expect(result.error).toContain("bad input")
  })

  it("取消会结束进程并返回 aborted", async () => {
    const controller = new AbortController()
    const pending = runProcess(process.execPath, ["-e", "setTimeout(() => {}, 30000)"], {
      signal: controller.signal,
    })
    setTimeout(() => controller.abort(), 80)
    const result = await pending
    expect(result.success).toBe(false)
    expect(result.aborted).toBe(true)
  })

  it("探测不存在的可执行文件安全返回 false", async () => {
    const previous = process.env.PATH
    process.env.PATH = ""
    try {
      expect(await probeExecutable("definitely-not-a-real-binary-xyz", ["-version"], 2000)).toBe(false)
    } finally {
      process.env.PATH = previous
    }
  })
})
