import type {
  PermissionDiagnosis,
  ToolDraft,
} from "../types"
import {
  describe,
  expect,
  it,
} from "vitest"
import {
  computeDraftAutoFill,
  isSameDiagnosisTarget,
} from "./draftAssistant"

function makeDiagnosis(partial: Partial<PermissionDiagnosis> = {}): PermissionDiagnosis {
  return {
    checkedAt: 0,
    exists: true,
    kind: "exe",
    arch: "x64",
    size: 1,
    manifestSource: "embedded",
    manifestLevel: "asInvoker",
    uiAccess: false,
    requiresAdmin: false,
    recommendedElevate: false,
    recommendation: "notRequired",
    reasonCode: "manifestAsInvoker",
    ...partial,
  }
}

function makeDraft(partial: Partial<ToolDraft> = {}): ToolDraft {
  return {
    name: "我的自定义名称",
    path: "C:\\Tools\\custom.exe",
    args: "",
    workingDir: "D:\\WorkDir",
    requireAdmin: true,
    location: "desktop",
    customDir: "",
    ...partial,
  }
}

describe("draftAssistant", () => {
  it("路径规范化后比较，空路径不算匹配", () => {
    expect(isSameDiagnosisTarget("C:/Tools/custom.exe", "c:\\tools\\custom.exe")).toBe(true)
    expect(isSameDiagnosisTarget("", "")).toBe(false)
    expect(isSameDiagnosisTarget("C:\\a.exe", "C:\\b.exe")).toBe(false)
  })

  it("编辑模式绝不自动覆盖已保存字段", () => {
    const patch = computeDraftAutoFill({
      editing: true,
      draft: makeDraft(),
      diagnosis: makeDiagnosis({ targetPath: "C:\\Tools\\custom.exe" }),
      touched: {
        name: false,
        workingDir: false,
        requireAdmin: false,
      },
      fallbackName: "快捷方式",
    })
    expect(patch).toEqual({})
  })

  it("新增模式仅在诊断目标匹配且字段未改动时填充", () => {
    const draft = makeDraft({
      name: "",
      workingDir: "",
      requireAdmin: false,
    })
    const patch = computeDraftAutoFill({
      editing: false,
      draft,
      diagnosis: makeDiagnosis({
        targetPath: "C:/Tools/custom.exe",
        recommendedElevate: true,
      }),
      touched: {
        name: false,
        workingDir: true,
        requireAdmin: false,
      },
      fallbackName: "快捷方式",
    })
    expect(patch.requireAdmin).toBe(true)
    expect(patch.name).toBe("custom")
    expect("workingDir" in patch).toBe(false)
  })

  it("诊断路径与草稿不一致时不做任何填充", () => {
    const patch = computeDraftAutoFill({
      editing: false,
      draft: makeDraft({ path: "C:\\Tools\\new.exe" }),
      diagnosis: makeDiagnosis({ targetPath: "C:\\Tools\\old.exe" }),
      touched: {
        name: false,
        workingDir: false,
        requireAdmin: false,
      },
      fallbackName: "快捷方式",
    })
    expect(patch).toEqual({})
  })
})
