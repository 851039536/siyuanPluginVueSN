// src/features/gitPush/utils/conflictText.spec.ts — 冲突文本解析 / 按块合并的纯函数回归
//
// 锁住四件事：
//   ① 标准冲突块、diff3（含 ||||||| base）与多块文件的解析结果；
//   ② 写回时保留行尾风格（CRLF）与 BOM，未选中的普通文本原样保留；
//   ③ ours / theirs / both 三种选择重建出的内容；
//   ④ 标记残缺/嵌套时 ok=false 且拒绝按块写回（防「半截文件被写回去」）。
import { describe, expect, it } from "vitest"
import {
  applyConflictChoices,
  conflictCapabilities,
  parseConflictText,
} from "./conflictText"

describe("parseConflictText", () => {
  it("解析单个标准冲突块：文本段 + 冲突块 + 文本段", () => {
    const text = [
      "line-before",
      "<<<<<<< HEAD",
      "our-1",
      "our-2",
      "=======",
      "their-1",
      ">>>>>>> origin/main",
      "line-after",
    ].join("\n")

    const doc = parseConflictText(text)

    expect(doc.ok).toBe(true)
    expect(doc.hunks).toHaveLength(1)
    const hunk = doc.hunks[0]
    expect(hunk?.oursLabel).toBe("HEAD")
    expect(hunk?.theirsLabel).toBe("origin/main")
    expect(hunk?.ours).toEqual(["our-1", "our-2"])
    expect(hunk?.theirs).toEqual(["their-1"])
    expect(hunk?.base).toEqual([])
    expect(hunk?.startLine).toBe(2)
    expect(doc.segments.map((s) => s.kind)).toEqual(["text", "hunk", "text"])
    expect(doc.segments[0]).toEqual({ kind: "text", lines: ["line-before"] })
    expect(doc.segments[2]).toEqual({ kind: "text", lines: ["line-after"] })
  })

  it("解析 diff3 样式（含共同祖先段）", () => {
    const text = [
      "<<<<<<< HEAD",
      "ours",
      "||||||| merged common ancestors",
      "base",
      "=======",
      "theirs",
      ">>>>>>> feature",
    ].join("\n")

    const doc = parseConflictText(text)

    expect(doc.ok).toBe(true)
    expect(doc.hunks[0]?.base).toEqual(["base"])
    expect(doc.hunks[0]?.ours).toEqual(["ours"])
    expect(doc.hunks[0]?.theirs).toEqual(["theirs"])
  })

  it("多冲突块按出现顺序编号", () => {
    const text = [
      "<<<<<<< HEAD",
      "a1",
      "=======",
      "b1",
      ">>>>>>> remote",
      "middle",
      "<<<<<<< HEAD",
      "a2",
      "=======",
      "b2",
      ">>>>>>> remote",
    ].join("\n")

    const doc = parseConflictText(text)

    expect(doc.ok).toBe(true)
    expect(doc.hunks).toHaveLength(2)
    expect(doc.hunks.map((h) => h.index)).toEqual([0, 1])
    expect(doc.hunks[1]?.ours).toEqual(["a2"])
    expect(doc.segments.map((s) => s.kind)).toEqual(["hunk", "text", "hunk"])
  })

  it("识别 CRLF 与 BOM（写回时原样还原）", () => {
    const doc = parseConflictText("\uFEFFpre\r\n<<<<<<< HEAD\r\nx\r\n=======\r\ny\r\n>>>>>>> r\r\n")

    expect(doc.bom).toBe(true)
    expect(doc.eol).toBe("\r\n")
    expect(doc.ok).toBe(true)
    expect(doc.hunks[0]?.ours).toEqual(["x"])
  })

  it("标记残缺（缺 >>>>>>>）：ok=false，且把原文当文本保留", () => {
    const text = ["before", "<<<<<<< HEAD", "a", "=======", "b", "after"].join("\n")

    const doc = parseConflictText(text)

    expect(doc.ok).toBe(false)
    expect(doc.hunks).toHaveLength(0)
    expect(doc.segments).toEqual([{ kind: "text", lines: text.split("\n") }])
  })

  it("嵌套冲突标记：ok=false（不做半解析）", () => {
    const text = [
      "<<<<<<< HEAD",
      "<<<<<<< nested",
      "=======",
      ">>>>>>> r",
      "=======",
      ">>>>>>> r",
    ].join("\n")

    expect(parseConflictText(text).ok).toBe(false)
  })

  it("行首不是恰好 7 个标记字符时按普通文本保留", () => {
    // 8 个 `<`：前 7 个之后紧跟 `<`（不是空格/行尾），不构成冲突标记
    const doc = parseConflictText("<<<<<<<< 8个\nplain")

    expect(doc.ok).toBe(true)
    expect(doc.hunks).toHaveLength(0)
    expect(doc.segments).toEqual([{ kind: "text", lines: ["<<<<<<<< 8个", "plain"] }])
  })
})

describe("applyConflictChoices", () => {
  const text = [
    "head",
    "<<<<<<< HEAD",
    "ours-1",
    "=======",
    "theirs-1",
    ">>>>>>> origin/main",
    "tail",
  ].join("\n")

  it("取本地侧", () => {
    expect(applyConflictChoices(parseConflictText(text), ["ours"]))
      .toBe(["head", "ours-1", "tail"].join("\n"))
  })

  it("取远程侧", () => {
    expect(applyConflictChoices(parseConflictText(text), ["theirs"]))
      .toBe(["head", "theirs-1", "tail"].join("\n"))
  })

  it("两边都保留（本地在前）", () => {
    expect(applyConflictChoices(parseConflictText(text), ["both"]))
      .toBe(["head", "ours-1", "theirs-1", "tail"].join("\n"))
  })

  it("两边都保留（远程在前）", () => {
    expect(applyConflictChoices(parseConflictText(text), ["both"], { bothOrder: "theirs-first" }))
      .toBe(["head", "theirs-1", "ours-1", "tail"].join("\n"))
  })

  it("多块分别选择并保留 CRLF / BOM", () => {
    const doc = parseConflictText("\uFEFFa\r\n<<<<<<< HEAD\r\n1\r\n=======\r\n2\r\n>>>>>>> r\r\nb\r\n<<<<<<< HEAD\r\n3\r\n=======\r\n4\r\n>>>>>>> r")

    expect(applyConflictChoices(doc, ["theirs", "ours"]))
      .toBe("\uFEFFa\r\n2\r\nb\r\n3")
  })

  it("解析不完整或选择数量不匹配时抛错（禁止写回）", () => {
    const bad = parseConflictText("<<<<<<< HEAD\nx")
    expect(() => applyConflictChoices(bad, ["ours"])).toThrow()
    expect(() => applyConflictChoices(parseConflictText(text), [])).toThrow()
  })
})

describe("conflictCapabilities", () => {
  it("两侧都有 stage：UU / AA 可整文件选边", () => {
    expect(conflictCapabilities("UU")).toEqual({ canUseOurs: true, canUseTheirs: true, canRemove: false })
    expect(conflictCapabilities("AA")).toEqual({ canUseOurs: true, canUseTheirs: true, canRemove: false })
  })

  it("缺 stage 的冲突码只开放存在的一侧", () => {
    expect(conflictCapabilities("DU")).toEqual({ canUseOurs: false, canUseTheirs: true, canRemove: true })
    expect(conflictCapabilities("UD")).toEqual({ canUseOurs: true, canUseTheirs: false, canRemove: true })
    expect(conflictCapabilities("AU")).toEqual({ canUseOurs: true, canUseTheirs: false, canRemove: false })
    expect(conflictCapabilities("UA")).toEqual({ canUseOurs: false, canUseTheirs: true, canRemove: false })
  })

  it("DD 两侧都缺失，只能保留删除", () => {
    expect(conflictCapabilities("DD")).toEqual({ canUseOurs: false, canUseTheirs: false, canRemove: true })
  })

  it("未知冲突码回退到旧宽松行为", () => {
    expect(conflictCapabilities(undefined)).toEqual({ canUseOurs: true, canUseTheirs: true, canRemove: false })
    expect(conflictCapabilities("XY")).toEqual({ canUseOurs: true, canUseTheirs: true, canRemove: false })
  })
})
