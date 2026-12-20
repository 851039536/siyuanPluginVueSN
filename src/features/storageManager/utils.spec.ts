/**
 * 数据管理 - 纯函数测试
 */
import {
  describe,
  expect,
  it,
} from "vitest"
import {
  formatBytes,
  formatTemplate,
  formatTime,
  GROWTH_WARNING_BYTES,
  isGrowthWarning,
  isNotFoundError,
  sum,
  translateError,
} from "./utils"

describe("formatBytes", () => {
  it("按 B / KB / MB 分档", () => {
    expect(formatBytes(0)).toBe("0 B")
    expect(formatBytes(512)).toBe("512 B")
    expect(formatBytes(2048)).toBe("2.0 KB")
    expect(formatBytes(3 * 1024 * 1024)).toBe("3.00 MB")
  })

  it("非法值归零", () => {
    expect(formatBytes(Number.NaN)).toBe("0 B")
    expect(formatBytes(-1)).toBe("0 B")
  })
})

describe("isGrowthWarning", () => {
  it("只有增长型且超过阈值才告警", () => {
    expect(isGrowthWarning(true, GROWTH_WARNING_BYTES + 1)).toBe(true)
    expect(isGrowthWarning(true, GROWTH_WARNING_BYTES)).toBe(false)
    expect(isGrowthWarning(false, GROWTH_WARNING_BYTES * 10)).toBe(false)
  })
})

describe("sum", () => {
  it("空数组为 0", () => {
    expect(sum([])).toBe(0)
    expect(sum([1, 2, 3])).toBe(6)
  })
})

describe("formatTime", () => {
  it("空值显示占位符", () => {
    expect(formatTime(undefined)).toBe("—")
    expect(formatTime(0)).toBe("—")
  })
})

describe("isNotFoundError", () => {
  it("仅 ENOENT 算不存在，权限等其他错误不算", () => {
    expect(isNotFoundError({ code: "ENOENT" })).toBe(true)
    expect(isNotFoundError({ code: "EACCES" })).toBe(false)
    expect(isNotFoundError(new Error("boom"))).toBe(false)
    expect(isNotFoundError(null)).toBe(false)
  })
})

describe("formatTemplate", () => {
  it("按序号填充占位符，缺失参数为空串", () => {
    expect(formatTemplate("{0} 占用 {1}，{2}", "槽位", "2 KB")).toBe("槽位 占用 2 KB，")
  })

  it("模板缺失返回空串", () => {
    expect(formatTemplate(undefined, "x")).toBe("")
  })
})

describe("translateError", () => {
  it("命中错误码返回译文，未命中返回原码，空码返回空串", () => {
    const errors = { invalidZip: "不是有效备份" }
    expect(translateError("invalidZip", errors)).toBe("不是有效备份")
    expect(translateError("unknownCode", errors)).toBe("unknownCode")
    expect(translateError(undefined, errors)).toBe("")
    expect(translateError("invalidZip")).toBe("invalidZip")
  })
})
