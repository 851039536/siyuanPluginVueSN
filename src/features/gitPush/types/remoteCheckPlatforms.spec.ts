import { describe, expect, it } from "vitest"
import {
  ALL_REMOTE_CHECK_PLATFORMS,
  clampRemoteCheckPlatforms,
  DEFAULT_REMOTE_CHECK_PLATFORMS,
} from "./remoteCheckPlatforms"

describe("clampRemoteCheckPlatforms", () => {
  it("缺省/非法/空列表回落为全部平台", () => {
    expect(clampRemoteCheckPlatforms(undefined)).toEqual(DEFAULT_REMOTE_CHECK_PLATFORMS)
    expect(clampRemoteCheckPlatforms("github")).toEqual(DEFAULT_REMOTE_CHECK_PLATFORMS)
    expect(clampRemoteCheckPlatforms([])).toEqual(DEFAULT_REMOTE_CHECK_PLATFORMS)
    expect(clampRemoteCheckPlatforms([123, "unknown"])).toEqual(DEFAULT_REMOTE_CHECK_PLATFORMS)
  })

  it("去重、过滤未知平台，并按固定展示顺序返回", () => {
    expect(clampRemoteCheckPlatforms(["cnb", "github", "cnb", "bad"])).toEqual(["github", "cnb"])
    expect(clampRemoteCheckPlatforms([...ALL_REMOTE_CHECK_PLATFORMS].reverse())).toEqual(ALL_REMOTE_CHECK_PLATFORMS)
  })
})
