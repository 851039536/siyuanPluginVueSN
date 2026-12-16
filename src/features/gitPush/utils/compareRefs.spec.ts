import { describe, expect, it } from "vitest"
import {
  parseCompareCounts,
  parseCompareMergeBase,
  parseCompareRefs,
} from "./compareRefs"

function refLine(fields: {
  head?: string
  name: string
  shortHash: string
  date: string
  symref?: string
  refname: string
}): string {
  return [
    fields.head ?? " ",
    fields.name,
    fields.shortHash,
    fields.date,
    fields.symref ?? "",
    fields.refname,
  ].join("\0")
}

describe("parseCompareRefs", () => {
  it("过滤符号引用，当前分支置顶，本地分支先于远程分支", () => {
    const raw = [
      refLine({
        name: "origin/main",
        shortHash: "aaa1111",
        date: "2026-12-15T10:00:00+08:00",
        refname: "refs/remotes/origin/main",
      }),
      refLine({
        head: "*",
        name: "main",
        shortHash: "bbb2222",
        date: "2026-12-16T09:00:00+08:00",
        refname: "refs/heads/main",
      }),
      refLine({
        name: "feature/demo",
        shortHash: "ccc3333",
        date: "2026-12-14T08:00:00+08:00",
        refname: "refs/heads/feature/demo",
      }),
      refLine({
        name: "origin/HEAD",
        shortHash: "aaa1111",
        date: "2026-12-15T10:00:00+08:00",
        symref: "refs/remotes/origin/main",
        refname: "refs/remotes/origin/HEAD",
      }),
      refLine({
        name: "origin/feature/demo",
        shortHash: "ccc3333",
        date: "2026-12-14T08:00:00+08:00",
        refname: "refs/remotes/origin/feature/demo",
      }),
    ].join("\n")

    const refs = parseCompareRefs(raw)
    expect(refs.map((ref) => ref.name)).toEqual([
      "main",
      "feature/demo",
      "origin/main",
      "origin/feature/demo",
    ])
    expect(refs[0]).toMatchObject({
      refname: "refs/heads/main",
      shortHash: "bbb2222",
      date: "2026-12-16T09:00:00+08:00",
      kind: "local",
      current: true,
    })
    expect(refs[1].current).toBe(false)
    expect(refs[2].kind).toBe("remote")
    expect(refs.some((ref) => ref.name === "origin/HEAD")).toBe(false)
  })

  it("忽略空行、残缺行与未知命名空间", () => {
    expect(parseCompareRefs("")).toEqual([])
    expect(parseCompareRefs("broken\0line\n")).toEqual([])
    expect(parseCompareRefs(refLine({
      name: "tag/v1",
      shortHash: "ddd4444",
      date: "2026-12-16T09:00:00+08:00",
      refname: "refs/tags/v1",
    }))).toEqual([])
  })

  it("本地与远程短名相同时都保留各自的完整 refname", () => {
    const raw = [
      refLine({
        name: "origin/main",
        shortHash: "aaa1111",
        date: "2026-12-15T10:00:00+08:00",
        refname: "refs/heads/origin/main",
      }),
      refLine({
        name: "origin/main",
        shortHash: "bbb2222",
        date: "2026-12-16T10:00:00+08:00",
        refname: "refs/remotes/origin/main",
      }),
    ].join("\n")

    expect(parseCompareRefs(raw)).toEqual([
      {
        name: "origin/main",
        refname: "refs/heads/origin/main",
        shortHash: "aaa1111",
        date: "2026-12-15T10:00:00+08:00",
        kind: "local",
        current: false,
      },
      {
        name: "origin/main",
        refname: "refs/remotes/origin/main",
        shortHash: "bbb2222",
        date: "2026-12-16T10:00:00+08:00",
        kind: "remote",
        current: false,
      },
    ])
  })
})

describe("parseCompareCounts", () => {
  it("解析左右方向计数（基线独有 / 目标独有）", () => {
    expect(parseCompareCounts("1\t4\n")).toEqual({ baseOnly: 1, targetOnly: 4 })
    expect(parseCompareCounts("0 0")).toEqual({ baseOnly: 0, targetOnly: 0 })
  })

  it("空输出或非法值归零", () => {
    expect(parseCompareCounts("")).toEqual({ baseOnly: 0, targetOnly: 0 })
    expect(parseCompareCounts("oops\tbad")).toEqual({ baseOnly: 0, targetOnly: 0 })
    expect(parseCompareCounts("3")).toEqual({ baseOnly: 3, targetOnly: 0 })
  })
})

describe("parseCompareMergeBase", () => {
  it("解析完整 hash、短 hash 与标题", () => {
    const raw = "0123456789abcdef0123456789abcdef01234567\0abcdef1\0chore: base\n"
    expect(parseCompareMergeBase(raw)).toEqual({
      hash: "0123456789abcdef0123456789abcdef01234567",
      shortHash: "abcdef1",
      subject: "chore: base",
    })
  })

  it("无输出或字段不完整返回 null", () => {
    expect(parseCompareMergeBase("")).toBeNull()
    expect(parseCompareMergeBase("\n")).toBeNull()
    expect(parseCompareMergeBase("\0abcdef1\0subject")).toBeNull()
  })
})
