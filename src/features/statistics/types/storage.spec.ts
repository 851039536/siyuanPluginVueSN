import {
  describe,
  expect,
  it,
} from "vitest"
import {
  DEFAULT_STATISTICS_SETTINGS,
  normalizeStatisticsSettings,
} from "./storage"

describe("normalizeStatisticsSettings", () => {
  it("合法设置原样保留", () => {
    expect(normalizeStatisticsSettings({
      autoRefreshEnabled: true,
      refreshInterval: 60,
    })).toEqual({
      autoRefreshEnabled: true,
      refreshInterval: 60,
    })
  })

  it("缺失、非对象或损坏字段回退默认值", () => {
    expect(normalizeStatisticsSettings(undefined)).toEqual(DEFAULT_STATISTICS_SETTINGS)
    expect(normalizeStatisticsSettings("bad")).toEqual(DEFAULT_STATISTICS_SETTINGS)
    expect(normalizeStatisticsSettings({
      autoRefreshEnabled: "true",
      refreshInterval: 0.1,
    })).toEqual(DEFAULT_STATISTICS_SETTINGS)
  })

  it("白名单外的间隔不使用，即使开关为真也只保留开关", () => {
    expect(normalizeStatisticsSettings({
      autoRefreshEnabled: true,
      refreshInterval: 9999,
    })).toEqual({
      autoRefreshEnabled: true,
      refreshInterval: DEFAULT_STATISTICS_SETTINGS.refreshInterval,
    })
  })
})
