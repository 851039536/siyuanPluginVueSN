import { describe, expect, it } from "vitest"
import { createFfmpegProgressHandler, validateBitrate, validateCrf } from "./ffmpeg"

describe("ffmpeg argument validation", () => {
  it("只接受合法的正数比特率和单位", () => {
    expect(validateBitrate("1000k")).toBe("1000k")
    expect(validateBitrate("2M")).toBe("2M")
    expect(validateBitrate(" 500 k ")).toBe("500k")

    for (const invalid of ["", "0", "abc", "-1M", "1000k -i x", "1M; calc", "1G"]) {
      expect(() => validateBitrate(invalid)).toThrow()
    }
  })

  it("CRF 仅接受 0–51 的整数", () => {
    expect(validateCrf(0)).toBe(0)
    expect(validateCrf(51)).toBe(51)
    for (const invalid of [-1, 52, 23.5, Number.NaN]) {
      expect(() => validateCrf(invalid)).toThrow()
    }
  })

  it("进度只随真实输出时间递增并封顶 99，完成由调用方标记 100", () => {
    const seen: number[] = []
    const handler = createFfmpegProgressHandler(10, (value) => seen.push(value))
    handler("out_time_us=2500000")
    handler("out_time_us=5000000")
    handler("out_time_us=999999999")
    handler("progress=continue")
    expect(seen).toEqual([25, 50, 99])
  })

  it("未知时长不产生伪造百分比", () => {
    const seen: number[] = []
    const handler = createFfmpegProgressHandler(0, (value) => seen.push(value))
    handler("out_time_us=1000000")
    expect(seen).toEqual([])
  })
})
