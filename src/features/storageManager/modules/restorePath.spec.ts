import {
  describe,
  expect,
  it,
} from "vitest"
import {
  isRestorableFilePath,
  MAX_RESTORE_BYTES,
  MAX_RESTORE_FILES,
  normalizeZipPath,
  restoreLimitError,
} from "./restorePath"

describe("normalizeZipPath", () => {
  it("反斜杠统一为正斜杠", () => {
    expect(normalizeZipPath("git-push-index\\a\\b.ndjson")).toBe("git-push-index/a/b.ndjson")
  })
})

describe("isRestorableFilePath", () => {
  it.each([
    "git-push-index/a.commits.ndjson",
    "git-push-index/repo/sub/index.ndjson",
    "git-push-index/a..b.ndjson",
    "git-push-index\\repo\\index.ndjson",
  ])("允许可还原目录内的普通相对路径：%s", (path) => {
    expect(isRestorableFilePath(path)).toBe(true)
  })

  it.each([
    "other/index.ndjson",
    "git-push-index/",
    "git-push-index/../evil.txt",
    "git-push-index/a/../../evil.txt",
    "git-push-index/./a.ndjson",
    "git-push-index//a.ndjson",
    "git-push-index\\..\\evil.txt",
    "../git-push-index/a.ndjson",
  ])("拒绝前缀外与路径逃逸写法：%s", (path) => {
    expect(isRestorableFilePath(path)).toBe(false)
  })
})

describe("restoreLimitError", () => {
  it("达到上限不算超限，超过才报错", () => {
    expect(restoreLimitError(MAX_RESTORE_FILES, MAX_RESTORE_BYTES)).toBeNull()
    expect(restoreLimitError(MAX_RESTORE_FILES + 1, 0)).toBe("tooManyFiles")
    expect(restoreLimitError(1, MAX_RESTORE_BYTES + 1)).toBe("restoreTooLarge")
  })
})
