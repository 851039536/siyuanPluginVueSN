import { describe, expect, it } from "vitest"
import { readFileSync } from "node:fs"
import { generateLevelDisplayCss, generateTabPinCSS } from "./utils/styles"
import { normalizeGeneralSetting } from "./settingsModules"
import { DEFAULT_CODEBLOCK_SETTINGS, DEFAULT_DOC_COUNT_SETTINGS } from "./types/storage"

describe("通用设置归一化", () => {
  it("缺失字段补齐默认值，不沿用上一次对象的引用", () => {
    const first = normalizeGeneralSetting("codeblock", { enabled: true })
    const second = normalizeGeneralSetting("codeblock", null)
    expect(first.enabled).toBe(true)
    expect(first.style).toBe(DEFAULT_CODEBLOCK_SETTINGS.style)
    expect(second.enabled).toBe(DEFAULT_CODEBLOCK_SETTINGS.enabled)
    expect(second).not.toBe(first)
  })

  it("数值被钳制，非法选项回退默认值", () => {
    const code = normalizeGeneralSetting("codeblock", { collapseHeight: -20, borderRadius: 999 })
    expect(code.collapseHeight).toBe(80)
    expect(code.borderRadius).toBe(32)

    const doc = normalizeGeneralSetting("docCount", {
      opacity: 4,
      displayFormat: "unknown",
      updateInterval: "-1",
    })
    expect(doc.opacity).toBe(1)
    expect(doc.displayFormat).toBe(DEFAULT_DOC_COUNT_SETTINGS.displayFormat)
    expect(doc.updateInterval).toBe(DEFAULT_DOC_COUNT_SETTINGS.updateInterval)
  })

  it("旧版无效页签背景被归一为不注入背景", () => {
    const tab = normalizeGeneralSetting("tabPin", {
      backgroundColor: "rgba(var(--b3-theme-primary-rgb), 0.1)",
    })
    expect(tab.backgroundColor).toBe("")
    expect(generateTabPinCSS(tab)).not.toContain("background:")
  })

  it("代码块归一化丢弃已交给思源的颜色、行号和字体字段", () => {
    const code = normalizeGeneralSetting("codeblock", {
      codeFontFamily: "Comic Sans",
      lineNumberColor: "red",
      keywordColor: "pink",
      enabled: true,
    })
    expect(code.enabled).toBe(true)
    expect("codeFontFamily" in code).toBe(false)
    expect("lineNumberColor" in code).toBe(false)
    expect("keywordColor" in code).toBe(false)
  })

  it("代码块外观不再自造行号或覆盖代码内容排版", () => {
    const scss = readFileSync(new URL("./styles/codeblockThemes.scss", import.meta.url), "utf8")
    expect(scss).not.toContain(".li::before")
    expect(scss).not.toContain("counter-increment")
    expect(scss).not.toContain("protyle-linenumber__rows")
    expect(scss).not.toMatch(/\.hljs\s*\{[^}]*line-height/s)
  })

  it("标题自定义默认关闭，原生编号方案和脏数据不会进入活动样式", () => {
    const heading = normalizeGeneralSetting("heading", {
      levelDisplay: "number",
      colors: { h1: "red; } body { display:none" },
    })
    expect(heading.enabled).toBe(false)
    expect(heading.levelDisplay).toBe("none")
    expect(heading.colors.h1).toBe("#F39A94")
    expect(heading.customMarkers).toHaveLength(6)
  })

  it("自定义标题装饰作为 CSS 字符串转义", () => {
    const css = generateLevelDisplayCss("custom", ['a"b\\c', "x", "y", "z", "m", "n"])
    expect(css).toContain('content: "  a\\"b\\\\c"')
  })
})
