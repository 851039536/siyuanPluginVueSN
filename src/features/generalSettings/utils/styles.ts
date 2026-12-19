/**
 * 通用设置 - 样式工具函数
 */
import type { IconKey } from "@/config/icons"
import type {
  CodeBlockSettings,
  DocumentFontSettings,
  HeadingColors,
  ListStyleSettings,
  TableStyleSettings,
  TabPinSettings,
} from "../types/storage"
import {
  injectStyle,
} from "@/utils/domUtils"
import { LEGACY_TABPIN_DEFAULT_BACKGROUND } from "../types/storage"
import { setGeneralSettingsCss } from "./ownedStyle"

export const CODEBLOCK_STYLES = [
  "default",
  "github",
  "mac",
] as const
export type CodeBlockStyle = (typeof CODEBLOCK_STYLES)[number]

/** 代码块风格呈现层元数据（图标 + i18n 名称/描述键），新增风格在此单点登记 */
export interface CodeBlockStyleMeta {
  style: CodeBlockStyle
  iconKey: IconKey
  nameKey: string
  descKey: string
}

export const CODEBLOCK_STYLE_META: CodeBlockStyleMeta[] = [
  { style: "default", iconKey: "codeBlockDefault", nameKey: "defaultStyle", descKey: "defaultStyleDesc" },
  { style: "github", iconKey: "codeBlockGithub", nameKey: "githubStyle", descKey: "githubStyleDesc" },
  { style: "mac", iconKey: "codeBlockMac", nameKey: "macStyle", descKey: "macStyleDesc" },
]

export const HEADING_LEVEL_MAPPINGS: Record<string, string[]> = {
  number: ["1", "2", "3", "4", "5", "6"],
  roman: ["I", "II", "III", "IV", "V", "VI"],
  chinese: ["一", "二", "三", "四", "五", "六"],
  chineseUpper: ["壹", "贰", "叁", "肆", "伍", "陆"],
  dots: ["•", "••", "•••", "••••", "•••••", "••••••"],
  emoji: ["😀", "😁", "😂", "🤣", "😊", "😎"],
  star: ["⭐", "⭐⭐", "⭐⭐⭐", "⭐⭐⭐⭐", "⭐⭐⭐⭐⭐", "⭐⭐⭐⭐⭐⭐"],
  arrow: ["→", "→→", "→→→", "→→→→", "→→→→→", "→→→→→→"],
  tag: ["H1", "H2", "H3", "H4", "H5", "H6"],
  bracket: ["[1]", "[2]", "[3]", "[4]", "[5]", "[6]"],
}

/** 标题颜色预设风格调色板（下拉选择后整体套用） */
export const HEADING_COLOR_STYLES: Record<string, HeadingColors> = {
  default: { h1: "#F39A94", h2: "#F8D694", h3: "#B1DCB9", h4: "#AAD2FC", h5: "#AC9DC0", h6: "#D7D7D7" },
  github: { h1: "#0969DA", h2: "#1F883D", h3: "#9A6700", h4: "#8250DF", h5: "#CF222E", h6: "#57606A" },
  mac: { h1: "#007AFF", h2: "#34C759", h3: "#FF9500", h4: "#FF3B30", h5: "#AF52DE", h6: "#8E8E93" },
  cartoon: { h1: "#FF6B9D", h2: "#FFA07A", h3: "#FFD700", h4: "#98D8C8", h5: "#87CEFA", h6: "#DDA0DD" },
  rainbow: { h1: "#FF6B6B", h2: "#FFA500", h3: "#FFD700", h4: "#90EE90", h5: "#87CEEB", h6: "#DA70D6" },
  monochrome: { h1: "#2C3E50", h2: "#34495E", h3: "#546E7A", h4: "#607D8B", h5: "#90A4AE", h6: "#B0BEC5" },
  warm: { h1: "#FF6B6B", h2: "#FF8E53", h3: "#FFAB73", h4: "#FFC299", h5: "#FFD4B3", h6: "#FFE4CC" },
  cool: { h1: "#667EEA", h2: "#64B5F6", h3: "#4FC3F7", h4: "#4DD0E1", h5: "#4DB6AC", h6: "#81C784" },
  gradient: { h1: "#667EEA", h2: "#7E57C2", h3: "#AB47BC", h4: "#EC407A", h5: "#EF5350", h6: "#FF7043" },
}

export function checkIsMobile(): boolean {
  const userAgent = navigator.userAgent.toLowerCase()
  const mobileUA =
    /android|webos|iphone|ipad|ipod|blackberry|iemobile|opera mini|mobile|tablet/i.test(
      userAgent,
    )
  const screenWidth = window.innerWidth <= 768
  const hasTouchScreen =
    "ontouchstart" in window || navigator.maxTouchPoints > 0
  const isSiyuanMobile = (window as any)._siyuan_mobile === true
  return (
    mobileUA || screenWidth || (hasTouchScreen && mobileUA) || isSiyuanMobile
  )
}

export function applyCodeBlockStyle(style: CodeBlockStyle | string): void {
  CODEBLOCK_STYLES.forEach((s) =>
    document.body.classList.remove(`codeblock-style-${s}`),
  )
  document.body.classList.add(`codeblock-style-${style}`)
}

/** 将 hex 颜色转为 rgba，支持透明度（非 hex 输入原样返回，3 位 hex 自动展开） */
function hexToRgba(hex: string, opacity: number): string {
  const clamped = Math.min(1, Math.max(0, opacity))
  if (clamped >= 1) return hex
  if (!/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(hex)) return hex
  let h = hex.slice(1)
  if (h.length === 3) {
    h = h
      .split("")
      .map((c) => c + c)
      .join("")
  }
  const r = Number.parseInt(h.slice(0, 2), 16)
  const g = Number.parseInt(h.slice(2, 4), 16)
  const b = Number.parseInt(h.slice(4, 6), 16)
  return `rgba(${r}, ${g}, ${b}, ${Number(clamped.toFixed(2))})`
}

function safeCssValue(value: string, fallback: string): string {
  if (!value || /[;{}<>]/.test(value)) return fallback
  return value
}

/** 代码块外观扩展：不覆盖语法主题颜色和行号显隐，这两项由思源原生设置负责。 */
export function applyCodeBlockExtensionStyles(codeSettings: CodeBlockSettings): void {
  document.body.classList.toggle("gs-codeblock-enhanced", codeSettings.enabled)
  if (!codeSettings.enabled) {
    setGeneralSettingsCss("codeblock", "")
    return
  }
  const bg = hexToRgba(codeSettings.backgroundColor, codeSettings.backgroundColorOpacity)
  setGeneralSettingsCss("codeblock", `
    body.gs-codeblock-enhanced {
      --gs-codeblock-bg: ${safeCssValue(bg, "transparent")};
      --gs-codeblock-border-width: ${safeCssValue(String(codeSettings.borderWidth), "1")}px;
      --gs-codeblock-border-color: ${safeCssValue(codeSettings.borderColor, "transparent")};
      --gs-codeblock-radius: ${safeCssValue(String(codeSettings.borderRadius), "6")}px;
      --gs-codeblock-shadow: ${safeCssValue(codeSettings.boxShadow, "none")};
    }
  `)
}

export function generateLevelDisplayCss(
  style: string,
  customMarkers: string[],
): string {
  const levels =
    style === "custom"
      ? customMarkers
      : HEADING_LEVEL_MAPPINGS[style] || HEADING_LEVEL_MAPPINGS.number

  return levels
    .map((label, index) => {
      const level = index + 1
      const tagStyles =
        style === "tag"
          ? "background: rgba(var(--b3-theme-primary-rgb, 66, 133, 244), 0.15); padding: 2px 6px; border-radius: 4px; font-weight: 600; opacity: 0.7;"
          : ""

      return `
        .protyle-wysiwyg div[data-subtype="h${level}"][data-node-id]:not([type]) > div[contenteditable]:first-child::after,
        .protyle-wysiwyg div[data-subtype="h${level}"][data-node-id] > div.h${level}[contenteditable]::after {
          content: "  ${label}";
          font-size: 0.7em;
          opacity: 0.4;
          margin-left: 6px;
          vertical-align: middle;
          ${tagStyles}
        }
      `
    })
    .join("\n")
}

/**
 * 内置字体元数据（多个字体随插件分发）
 * - 霞鹜文楷（SIL OFL 1.1，可自由嵌入/修改/再分发）
 * - 新晰黑 Code / NeoXiHei Code（IPA Font License v1.0，等宽中文，适合代码/笔记）
 * label 为预设下拉展示名，两处设置面板（代码块 / 文档正文）的内置字体条目均由此派生
 */
export const BUILTIN_FONTS = [
  {
    fontFamily: "LXGW WenKai",
    label: "霞鹜文楷 (LXGW WenKai)",
    fileName: "LXGWWenKai-Regular.ttf",
    subDir: "fonts",
  },
  {
    fontFamily: "NeoXiHei Code",
    label: "新晰黑 Code (NeoXiHei)",
    fileName: "NeoXiHeiCode-Regular.ttf",
    subDir: "fonts",
  },
] as const

/** 判断字体族是否命中任一内置字体（随插件分发，无需系统安装） */
export function isBuiltinFontFamily(fontFamily: string): boolean {
  return BUILTIN_FONTS.some((font) => font.fontFamily === fontFamily)
}

/** 内置字体 @font-face 注入用的 <style> 元素 id */
export const BUILTIN_FONT_STYLE_ID = "builtin-font-face"

/**
 * 注入内置字体 @font-face：从 plugin.assetsPath（指向插件包 assets/ 目录）加载字体文件。
 * 系统未安装该字体时，浏览器会回退使用 @font-face 声明的内置资源，实现开箱即用。
 * @param assetsPath 插件静态资源根路径，通常为 plugin.assetsPath
 */
export function injectBuiltinFont(assetsPath: string): void {
  if (!assetsPath) {
    return
  }
  const base = assetsPath.replace(/\/+$/, "")
  const fontFaces = BUILTIN_FONTS.map(
    (font) => `@font-face {
      font-family: '${font.fontFamily}';
      src: url('${base}/${font.subDir}/${font.fileName}') format('truetype');
      font-weight: normal;
      font-style: normal;
      font-display: swap;
    }`,
  ).join("\n")
  injectStyle(BUILTIN_FONT_STYLE_ID, fontFaces)
}

export function applyDocumentFontStyles(fontSettings: DocumentFontSettings): void {
  try {
    const existingStyle = document.getElementById("document-font-settings")
    if (existingStyle) {
      existingStyle.remove()
    }

    if (!fontSettings.enabled) {
      return
    }

    const style = document.createElement("style")
    style.id = "document-font-settings"

    let fontFamily = ""
    if (fontSettings.fontFamily) {
      const fonts = fontSettings.fontFamily.split(",").map((f) => f.trim())
      fontFamily = `${fonts.map((f) => `'${f}'`).join(", ")}, `
    }

    style.textContent = `
      /* 编辑器内容区域 - 基础样式 */
      .protyle-wysiwyg {
        font-family: ${fontFamily}var(--b3-font-family) !important;
        font-size: ${fontSettings.fontSize}px !important;
        letter-spacing: ${fontSettings.letterSpacing}px !important;
        font-weight: ${fontSettings.fontWeight} !important;
      }

      /* 行高 */
      .protyle-wysiwyg [data-node-id][data-type="NodeParagraph"],
      .protyle-wysiwyg [data-node-id][data-type="NodeParagraph"] p,
      .protyle-wysiwyg [data-node-id][data-type="NodeParagraph"] div,
      .protyle-wysiwyg [data-node-id][data-type="NodeHeading"],
      .protyle-wysiwyg [data-node-id][data-type="NodeHeading"] div,
      .protyle-wysiwyg [data-node-id][data-type="NodeList"],
      .protyle-wysiwyg [data-node-id][data-type="NodeList"] li,
      .protyle-wysiwyg [data-node-id][data-type="NodeList"] p,
      .protyle-wysiwyg [data-node-id][data-type="NodeBlockquote"],
      .protyle-wysiwyg [data-node-id][data-type="NodeBlockquote"] p {
        line-height: ${fontSettings.lineHeight} !important;
      }

      /* 段落间距 */
      .protyle-wysiwyg [data-node-id][data-type="NodeParagraph"] {
        margin-bottom: ${fontSettings.paragraphSpacing}px !important;
      }

      /* 预览区域 - 基础样式 */
      .b3-typography {
        font-family: ${fontFamily}var(--b3-font-family) !important;
        font-size: ${fontSettings.fontSize}px !important;
        letter-spacing: ${fontSettings.letterSpacing}px !important;
        font-weight: ${fontSettings.fontWeight} !important;
      }

      /* 预览区域行高 */
      .b3-typography p,
      .b3-typography div,
      .b3-typography li,
      .b3-typography h1,
      .b3-typography h2,
      .b3-typography h3,
      .b3-typography h4,
      .b3-typography h5,
      .b3-typography h6 {
        line-height: ${fontSettings.lineHeight} !important;
      }

      .b3-typography p {
        margin-bottom: ${fontSettings.paragraphSpacing}px !important;
      }

      /* 导出预览 - 基础样式 */
      .render-node {
        font-family: ${fontFamily}var(--b3-font-family) !important;
        font-size: ${fontSettings.fontSize}px !important;
        letter-spacing: ${fontSettings.letterSpacing}px !important;
        font-weight: ${fontSettings.fontWeight} !important;
      }

      /* 导出预览行高 */
      .render-node p,
      .render-node div,
      .render-node li {
        line-height: ${fontSettings.lineHeight} !important;
      }

      /* 代码块保持原字体和行高 */
      .protyle-wysiwyg .code-block,
      .protyle-wysiwyg .code-block *,
      .b3-typography pre,
      .b3-typography pre code {
        font-family: var(--b3-font-family-code) !important;
        line-height: 1.5 !important;
      }
    `

    document.head.appendChild(style)
  } catch (error) {
    console.error("应用文档字体样式失败:", error)
  }
}

/**
 * 只应用原生字体设置没有的排版项。字体族、字号、行高、字重由思源编辑器设置负责，
 * 此处不再覆盖，避免两个设置入口争用同一属性。
 */
export function applyDocumentFontSpacing(fontSettings: DocumentFontSettings): void {
  if (!fontSettings.enabled) {
    setGeneralSettingsCss("documentFont", "")
    return
  }
  setGeneralSettingsCss("documentFont", `
    .protyle-wysiwyg,
    .b3-typography,
    .render-node {
      letter-spacing: ${fontSettings.letterSpacing}px !important;
    }
    .protyle-wysiwyg [data-node-id][data-type="NodeParagraph"],
    .b3-typography p {
      margin-bottom: ${fontSettings.paragraphSpacing}px !important;
    }
    /* 代码块及其原生行号列不继承正文字间距，避免两边字符宽度不同。 */
    .protyle-wysiwyg .code-block,
    .protyle-wysiwyg .code-block *,
    .b3-typography .code-block,
    .b3-typography .code-block * {
      letter-spacing: normal !important;
    }
  `)
}

/** 表格样式的 <style> 元素 id，组件与 GeneralSettings 共用同一注入点 */
export const TABLE_STYLE_ID = "table-style-settings"

/** 应用表格样式：enabled=false 时移除注入样式，组件与 GeneralSettings 共用 */
export function applyTableStyleCss(tableSettings: TableStyleSettings): void {
  try {
    if (!tableSettings.enabled) {
      setGeneralSettingsCss("tableStyle", "")
      return
    }

    const css = `
      .protyle-wysiwyg table {
        border-collapse: collapse;
        border-radius: ${tableSettings.borderRadius}px;
        overflow: hidden;
      }
      .protyle-wysiwyg table th,
      .protyle-wysiwyg table td {
        border: 1px solid ${tableSettings.cellBorderColor};
      }
      .protyle-wysiwyg table th {
        background-color: ${tableSettings.headerBackground};
        color: ${tableSettings.textColor};
      }
      .protyle-wysiwyg table tr:nth-child(odd) {
        background-color: ${tableSettings.oddRowBackground};
      }
      .protyle-wysiwyg table tr:nth-child(even) {
        background-color: ${tableSettings.evenRowBackground};
      }
      .protyle-wysiwyg table td {
        color: ${tableSettings.textColor};
      }
    `
    setGeneralSettingsCss("tableStyle", css)
  } catch (error) {
    console.error("应用表格样式失败:", error)
  }
}

/** 列表样式（增强）的 <style> 元素 id，组件与 GeneralSettings 共用同一注入点 */
export const LIST_STYLE_ID = "list-style-settings"

/** 构建列表样式增强 CSS（有序层级颜色 + 无序层级颜色/符号，纯函数） */
function buildListStyleEnhancedCss(s: ListStyleSettings): string {
  const orderedListCss = s.orderedListColors
    .map((color, index) => {
      const depth = '.li[data-subtype="o"] '.repeat(index)
      return `${depth}.li[data-subtype="o"] > .protyle-action--order {
        color: ${color} !important;
        font-weight: bold !important;
      }`
    })
    .join("\n")

  const unorderedListCss = s.unorderedListColors
    .map((color, index) => {
      const depth = '[data-subtype="u"] > '.repeat(index)
      // 各层级统一使用圆点符号
      return `${depth}.li[data-subtype="u"] > .protyle-action::before {
        content: "•";
        font-size: ${s.symbolSize}em;
        font-weight: bold;
        font-family: Arial;
        position: absolute;
        color: ${color} !important;
      }`
    })
    .join("\n")

  return `
    /* 有序列表样式 */
    ${orderedListCss}

    /* 无序列表样式 - 隐藏原始符号 */
    [data-subtype="u"] > .li[data-subtype="u"] > .protyle-action svg {
      color: transparent;
    }

    /* 无序列表符号 */
    ${unorderedListCss}

    /* 暗色主题适配 */
    :root[data-theme-mode="dark"] .li[data-subtype="o"] > .protyle-action--order,
    :root[data-theme-mode="dark"] .li[data-subtype="u"] > .protyle-action::before {
      opacity: 0.9;
    }
  `
}

/** 应用列表样式增强：enabled=false 时移除注入样式，组件与 GeneralSettings 共用 */
export function applyListStyleEnhancedCss(listSettings: ListStyleSettings): void {
  try {
    if (!listSettings.enabled) {
      setGeneralSettingsCss("listStyle", "")
      return
    }
    setGeneralSettingsCss("listStyle", buildListStyleEnhancedCss(listSettings))
  } catch (error) {
    console.error("应用列表样式失败:", error)
  }
}

/** 一次性迁移来的旧版用户手写 CSS；与结构化列表样式分开，用户可移除旧槽数据。 */
export function applyLegacyListCss(css: string): void {
  if (!css) {
    setGeneralSettingsCss("legacyListCss", "")
    return
  }
  setGeneralSettingsCss("legacyListCss", css)
}

/** 钉住页签样式的 <style> 元素 id，组件与 GeneralSettings 共用同一注入点 */
export const TAB_PIN_STYLE_ID = "tab-pin-settings-style"

/** 钉住页签显示模式呈现层元数据（图标 + i18n 标签键），新增模式在此单点登记 */
export interface TabPinModeMeta {
  mode: TabPinSettings["displayMode"]
  iconKey: IconKey
  labelKey: string
}

export const TAB_PIN_MODE_META: TabPinModeMeta[] = [
  { mode: "iconAndText", iconKey: "image", labelKey: "iconAndText" },
  { mode: "textOnly", iconKey: "format", labelKey: "textOnly" },
]

/** 归一钉住页签背景：空值与旧版无效默认表达式都视为「无自定义背景」 */
export function normalizeTabPinBackground(value?: string): string {
  const trimmed = value?.trim() || ""
  return trimmed === LEGACY_TABPIN_DEFAULT_BACKGROUND ? "" : trimmed
}

export function generateTabPinCSS(settings: TabPinSettings): string {
  let css = `
    .layout-tab-bar .item.item--pin .item__text {
      width: auto !important;
      max-width: none !important;
      display: flex !important;
    }
  `

  if (settings.displayMode === "textOnly") {
    css += `
      .layout-tab-bar .item.item--pin .item__icon,
      .layout-tab-bar .item.item--pin .item__graphic {
        display: none !important;
      }
    `
  }

  const background = normalizeTabPinBackground(settings.backgroundColor)
  css += `
    .layout-tab-bar .item.item--pin {
      ${background ? `background: ${background} !important;` : ""}
    }
  `

  return css
}
