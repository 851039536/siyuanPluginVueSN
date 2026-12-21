import { describe, expect, it } from "vitest"
import { countSeparators, iterateSeparated } from "./separatedText"

describe("separatedText", () => {
  it("iterateSeparated 与 split 结果一致（空串、首尾分隔符、多字符分隔符）", () => {
    for (const raw of ["", "a", "a|b", "|a||b|", "a<SEP>b<SEP>"]) {
      expect([...iterateSeparated(raw, raw.includes("<SEP>") ? "<SEP>" : "|")])
        .toEqual(raw.split(raw.includes("<SEP>") ? "<SEP>" : "|"))
    }
  })

  it("countSeparators 等于 split.length - 1，不做分段与子串分配", () => {
    expect(countSeparators("", "\x1e")).toBe(0)
    expect(countSeparators("a", "\x1e")).toBe(0)
    expect(countSeparators("\x1ea\x1eb", "\x1e")).toBe(2)
    expect(countSeparators("\x1ea\x1eb\x1e", "\x1e")).toBe(3)
    expect(countSeparators("abcabc", "abc")).toBe(2)
  })
})
