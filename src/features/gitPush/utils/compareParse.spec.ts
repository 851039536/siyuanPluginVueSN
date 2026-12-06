// 对比解析（纯函数）单测：提交日志四段字段、name-status 的普通/重命名行与容错。
import { describe, expect, it } from "vitest"
import { parseCompareLog, parseNameStatus } from "./compareParse"

describe("parseCompareLog", () => {
  it("按 NUL 拆分出 hash / 标题 / 作者 / 时间", () => {
    const raw = "abc123\0feat: 新功能\0Alice\0" + "2026-12-06T10:00:00+08:00"
    expect(parseCompareLog(raw)).toEqual([{
      hash: "abc123",
      subject: "feat: 新功能",
      author: "Alice",
      date: "2026-12-06T10:00:00+08:00",
    }])
  })

  it("空输入与空行被忽略", () => {
    expect(parseCompareLog("")).toEqual([])
    expect(parseCompareLog("\n\n")).toEqual([])
  })

  it("标题含空格与中文完整保留", () => {
    const [entry] = parseCompareLog("h\0fix: 修复 两个 问题\0Bob\0t")
    expect(entry.subject).toBe("fix: 修复 两个 问题")
  })
})

describe("parseNameStatus", () => {
  it("解析新增 / 修改 / 删除三种单路径状态", () => {
    const raw = ["A\tsrc/new.ts", "M\tsrc/a.ts", "D\tsrc/old.ts"].join("\n")
    expect(parseNameStatus(raw)).toEqual([
      { path: "src/new.ts", status: "added" },
      { path: "src/a.ts", status: "modified" },
      { path: "src/old.ts", status: "deleted" },
    ])
  })

  it("重命名行是三元组：保留新路径与原路径", () => {
    const raw = "R100\tsrc/old.ts\tsrc/new.ts"
    expect(parseNameStatus(raw)).toEqual([{
      path: "src/new.ts",
      status: "renamed",
      oldPath: "src/old.ts",
    }])
  })

  it("未知状态字母按 modified 处理，不丢行", () => {
    expect(parseNameStatus("X\tsrc/x.ts")).toEqual([{ path: "src/x.ts", status: "modified" }])
  })

  it("空行与空路径被过滤", () => {
    expect(parseNameStatus("\n\nM\t\n")).toEqual([])
  })
})
