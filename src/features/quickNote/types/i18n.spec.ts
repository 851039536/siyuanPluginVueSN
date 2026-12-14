/**
 * 速记文案读取测试
 *
 * 锁定两条契约：
 *   1. 白名单键与分片双向一致（漏登记 / 多登记 / 拼错都会失败）；
 *   2. 缺键补空串 —— 否则 undefined 会被渲染进界面，或回退成键名。
 */
import type { Plugin } from "siyuan"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  describe,
  expect,
  it,
} from "vitest"
import { getQuickNoteI18n } from "./i18n"

/** 中英文分片路径（vitest 的 cwd 为仓库根） */
const I18N_ZH = join(process.cwd(), "src", "i18n", "zh_CN", "quickNote.json")
const I18N_EN = join(process.cwd(), "src", "i18n", "en_US", "quickNote.json")

/** 读取分片内的 quickNote 命名空间 */
function readShard(filePath: string): Record<string, string> {
  const json = JSON.parse(readFileSync(filePath, "utf-8")) as { quickNote?: Record<string, string> }
  return json.quickNote ?? {}
}

/** 构造只带 i18n 的最小插件替身 */
function pluginWith(i18n: unknown): Plugin {
  return { i18n } as unknown as Plugin
}

describe("getQuickNoteI18n", () => {
  it("按白名单搬运键值", () => {
    const i18n = getQuickNoteI18n(pluginWith({ quickNote: { title: "速记", close: "关闭" } }))

    expect(i18n.title).toBe("速记")
    expect(i18n.close).toBe("关闭")
  })

  it("缺键补空串（而非 undefined 或键名）", () => {
    const i18n = getQuickNoteI18n(pluginWith({ quickNote: { title: "速记" } }))

    expect(i18n.noData).toBe("")
    expect(typeof i18n.noData).toBe("string")
  })

  it("插件未提供该命名空间时全部为空串", () => {
    const i18n = getQuickNoteI18n(pluginWith({}))

    expect(i18n.title).toBe("")
    expect(Object.values(i18n).every((v) => v === "")).toBe(true)
  })

  it("只输出白名单内的键（不整体透传 shard）", () => {
    const i18n = getQuickNoteI18n(pluginWith({
      quickNote: { title: "速记", someFutureKey: "未来新增" },
      otherFeature: { title: "别的模块" },
    }))

    expect(Object.keys(i18n)).not.toContain("someFutureKey")
    expect(Object.keys(i18n)).not.toContain("otherFeature")
  })

  it("plugin.i18n 缺失时不抛错", () => {
    expect(() => getQuickNoteI18n({} as Plugin)).not.toThrow()
    expect(getQuickNoteI18n({} as Plugin).title).toBe("")
  })
})

describe("白名单与 i18n 分片的契约", () => {
  it("与 zh_CN 分片双向对齐：登记不缺失、也不多余", () => {
    const shard = readShard(I18N_ZH)
    const keys = Object.keys(getQuickNoteI18n(pluginWith({ quickNote: shard }))).sort()

    // 任一方向漂移（白名单漏登记 / 多登记 / 拼错）都会在此失败
    expect(keys).toEqual(Object.keys(shard).sort())
  })

  it("喂入完整分片后无空值：白名单里的每个键在中英文里都真实存在", () => {
    for (const path of [I18N_ZH, I18N_EN]) {
      const i18n = getQuickNoteI18n(pluginWith({ quickNote: readShard(path) }))
      const missing = Object.entries(i18n).filter(([, value]) => value === "").map(([key]) => key)
      expect(missing, `${path} 缺失键`).toEqual([])
    }
  })
})
