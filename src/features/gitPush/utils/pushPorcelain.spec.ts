import { describe, expect, it } from "vitest"
import { parsePushPorcelain } from "./pushPorcelain"

describe("parsePushPorcelain", () => {
  it("正常状态行不进入用户 stdout，也不产生被拒记录", () => {
    const raw = [
      "To https://example.com/repo.git",
      "=\trefs/heads/main:refs/heads/main\t[up to date]",
      " \trefs/heads/feature:refs/heads/feature\t123..456",
      "Done",
    ].join("\n")

    expect(parsePushPorcelain(raw)).toEqual({ stdout: "", rejected: [] })
  })

  it("只把感叹号行认作拒绝，并保留 ref 与稳定原因分类", () => {
    const raw = [
      "To https://example.com/repo.git",
      "!\trefs/heads/main:refs/heads/main\t[rejected] (non-fast-forward)",
      "!\trefs/heads/old:refs/heads/old\t[rejected] (stale info)",
      "!\trefs/heads/hook:refs/heads/hook\t[remote rejected] (pre-receive hook declined)",
      "Done",
    ].join("\n")

    expect(parsePushPorcelain(raw).rejected).toEqual([
      { ref: "refs/heads/main", kind: "nonFastForward", summary: "[rejected] (non-fast-forward)" },
      { ref: "refs/heads/old", kind: "staleInfo", summary: "[rejected] (stale info)" },
      { ref: "refs/heads/hook", kind: "other", summary: "[remote rejected] (pre-receive hook declined)" },
    ])
  })

  it("保留非状态行的人类输出", () => {
    const raw = [
      "remote: 自定义提示",
      "!\trefs/heads/main:refs/heads/main\t[rejected] (fetch first)",
      "Done",
    ].join("\n")

    expect(parsePushPorcelain(raw).stdout).toBe("remote: 自定义提示")
  })
})
