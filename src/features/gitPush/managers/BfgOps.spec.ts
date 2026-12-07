// BFG 运行时层的纯函数回归：Java 版本解析与「Java 11 门槛」判定
//
// 背景：BFG 1.15 起要求 Java 11（JGit 6.x）。门槛判断依赖这里的主版本解析，
// 一旦把 "1.8.0_291" 解析成 1 或把 "21.0.9" 解析成 0，要么误拦可用环境、要么放行必然失败的 Java 8。
import { describe, expect, it } from "vitest"
import { parseJavaMajor, parseJavaVersion } from "./BfgOps"

describe("parseJavaVersion", () => {
  it("从 java -version 的输出里取出引号内的版本串", () => {
    expect(parseJavaVersion('openjdk version "21.0.9" 2025-10-21 LTS')).toBe("21.0.9")
    expect(parseJavaVersion('java version "1.8.0_291"')).toBe("1.8.0_291")
  })

  it("没有可识别的版本行时返回空串", () => {
    expect(parseJavaVersion("command not found")).toBe("")
  })
})

describe("parseJavaMajor", () => {
  it("Java 9+ 取第一段", () => {
    expect(parseJavaMajor("21.0.9")).toBe(21)
    expect(parseJavaMajor("17.0.2")).toBe(17)
    expect(parseJavaMajor("11")).toBe(11)
  })

  it("Java 8 及更早的 1.x 归一为主版本（1.8 → 8）", () => {
    expect(parseJavaMajor("1.8.0_291")).toBe(8)
    expect(parseJavaMajor("1.7.0_80")).toBe(7)
  })

  it("解析不出来返回 0：调用方据此放行，不拦可能可用的环境", () => {
    expect(parseJavaMajor("")).toBe(0)
    expect(parseJavaMajor("undetermined")).toBe(0)
  })
})
