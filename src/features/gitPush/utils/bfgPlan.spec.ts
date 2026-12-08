// BFG 清理参数单测：多值合并、大小写原样透传、替换规则文件条件
import type { BfgCleanPlan } from "../types/meta"
import { describe, expect, it } from "vitest"
import { buildBfgArgs } from "./bfgPlan"

function plan(patch: Partial<BfgCleanPlan> = {}): BfgCleanPlan {
  return {
    stripBiggerThanMb: 0,
    deleteFileGlobs: [],
    deleteFolderGlobs: [],
    replaceRules: [],
    ...patch,
  }
}

describe("buildBfgArgs", () => {
  it("空计划不产生任何参数", () => {
    expect(buildBfgArgs(plan())).toEqual([])
  })

  it("阈值单独生效", () => {
    expect(buildBfgArgs(plan({ stripBiggerThanMb: 50 }))).toEqual(["--strip-blobs-bigger-than", "50M"])
  })

  it("文件/目录 glob 合并为 {a,b} 单值，去重交给上游", () => {
    const args = buildBfgArgs(plan({
      deleteFileGlobs: ["id_rsa", "*.log"],
      deleteFolderGlobs: ["Library", "Temp"],
    }))
    expect(args).toEqual([
      "--delete-files", "{id_rsa,*.log}",
      "--delete-folders", "{Library,Temp}",
    ])
  })

  it("目录名大小写原样透传：BFG 区分大小写，不能归一成小写", () => {
    const args = buildBfgArgs(plan({ deleteFolderGlobs: ["CMakeFiles", "Binaries"] }))
    expect(args[1]).toBe("{CMakeFiles,Binaries}")
  })

  it("替换规则只在提供临时文件时才带 --replace-text", () => {
    const withRules = plan({ replaceRules: ["secret==>***REMOVED***"] })
    expect(buildBfgArgs(withRules)).toEqual([])
    expect(buildBfgArgs(withRules, "/tmp/replace-rules.txt")).toEqual(["--replace-text", "/tmp/replace-rules.txt"])
  })
})
