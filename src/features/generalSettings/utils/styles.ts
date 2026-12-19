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
import { emitCustomEvent } from "@/utils/eventBus"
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

export function applyCodeBlockEnhancedStyles(codeSettings: CodeBlockSettings): void {
  try {
    const existingStyle = document.getElementById("codeblock-enhanced-style")
    if (existingStyle) {
      existingStyle.remove()
    }

    if (!codeSettings.enabled) {
      return
    }

    const bg = hexToRgba(codeSettings.backgroundColor, codeSettings.backgroundColorOpacity)

    const style = document.createElement("style")
    style.id = "codeblock-enhanced-style"

    style.textContent = `
      /* 代码块基础样式 */
      .protyle-wysiwyg .code-block {
        background-color: ${bg} !important;
        border: ${codeSettings.borderWidth}px solid ${codeSettings.borderColor} !important;
        border-radius: ${codeSettings.borderRadius}px !important;
        box-shadow: ${codeSettings.boxShadow !== "none" ? codeSettings.boxShadow : "none"} !important;
      }

      /* 代码块内容 — hljs + 内层 code/span 均需覆盖，因为 SiYuan 的 code 元素自带 font-family */
      .protyle-wysiwyg .code-block .hljs,
      .protyle-wysiwyg .code-block .hljs code,
      .protyle-wysiwyg .code-block .hljs span {
        font-family: '${codeSettings.codeFontFamily}', monospace !important;
      }
      .protyle-wysiwyg .code-block .hljs {
        font-size: ${codeSettings.codeFontSize}px !important;
        line-height: ${codeSettings.codeLineHeight} !important;
        color: ${codeSettings.textColor} !important;
      }

      /* 行号样式（3.8.12 起行号在 .protyle-linenumber__rows 容器内，行号为子 span 的 ::before；关闭显示时隐藏容器） */
      .protyle-wysiwyg .code-block .protyle-linenumber__rows {
        background-color: ${codeSettings.lineNumberBackground} !important;
        ${codeSettings.showLineNumber ? "" : "display: none !important;"}
      }
      .protyle-wysiwyg .code-block .protyle-linenumber__rows > span {
        color: ${codeSettings.lineNumberColor} !important;
      }

      /* 代码高亮颜色 */
      .protyle-wysiwyg .code-block .hljs-keyword,
      .protyle-wysiwyg .code-block .hljs-selector-tag,
      .protyle-wysiwyg .code-block .hljs-built_in,
      .protyle-wysiwyg .code-block .hljs-name,
      .protyle-wysiwyg .code-block .hljs-tag {
        color: ${codeSettings.keywordColor} !important;
      }

      .protyle-wysiwyg .code-block .hljs-string,
      .protyle-wysiwyg .code-block .hljs-title,
      .protyle-wysiwyg .code-block .hljs-section,
      .protyle-wysiwyg .code-block .hljs-attribute,
      .protyle-wysiwyg .code-block .hljs-literal,
      .protyle-wysiwyg .code-block .hljs-template-tag,
      .protyle-wysiwyg .code-block .hljs-template-variable,
      .protyle-wysiwyg .code-block .hljs-type {
        color: ${codeSettings.stringColor} !important;
      }

      .protyle-wysiwyg .code-block .hljs-comment,
      .protyle-wysiwyg .code-block .hljs-quote {
        color: ${codeSettings.commentColor} !important;
      }

      .protyle-wysiwyg .code-block .hljs-function {
        color: ${codeSettings.functionColor} !important;
      }

      .protyle-wysiwyg .code-block .hljs-number {
        color: ${codeSettings.numberColor} !important;
      }

      /* 预览区域代码块 */
      .b3-typography pre,
      .b3-typography pre code,
      .b3-typography pre span {
        font-family: '${codeSettings.codeFontFamily}', monospace !important;
      }
      .b3-typography pre,
      .b3-typography pre code {
        font-size: ${codeSettings.codeFontSize}px !important;
        line-height: ${codeSettings.codeLineHeight} !important;
        background-color: ${bg} !important;
        border: ${codeSettings.borderWidth}px solid ${codeSettings.borderColor} !important;
        border-radius: ${codeSettings.borderRadius}px !important;
        color: ${codeSettings.textColor} !important;
      }

      /* 暗色主题适配 */
      :root[data-theme-mode="dark"] .protyle-wysiwyg .code-block {
        box-shadow: ${codeSettings.boxShadow !== "none" ? "0 2px 8px rgba(0, 0, 0, 0.3)" : "none"} !important;
      }
    `

    document.head.appendChild(style)
  } catch (error) {
    console.error("应用代码块增强样式失败:", error)
  }
}

/** 代码块外观扩展：不覆盖语法主题颜色和行号显隐，这两项由思源原生设置负责。 */
export function applyCodeBlockExtensionStyles(codeSettings: CodeBlockSettings): void {
  if (!codeSettings.enabled) {
    setGeneralSettingsCss("codeblock", "")
    return
  }
  const bg = hexToRgba(codeSettings.backgroundColor, codeSettings.backgroundColorOpacity)
  setGeneralSettingsCss("codeblock", `
    .protyle-wysiwyg .code-block {
      background-color: ${bg} !important;
      border: ${codeSettings.borderWidth}px solid ${codeSettings.borderColor} !important;
      border-radius: ${codeSettings.borderRadius}px !important;
      box-shadow: ${codeSettings.boxShadow !== "none" ? codeSettings.boxShadow : "none"} !important;
    }
    .protyle-wysiwyg .code-block .hljs,
    .protyle-wysiwyg .code-block .hljs code,
    .protyle-wysiwyg .code-block .hljs span {
      font-family: '${codeSettings.codeFontFamily}', monospace !important;
      font-size: ${codeSettings.codeFontSize}px !important;
      line-height: ${codeSettings.codeLineHeight} !important;
    }
    .b3-typography pre,
    .b3-typography pre code,
    .b3-typography pre span {
      font-family: '${codeSettings.codeFontFamily}', monospace !important;
      font-size: ${codeSettings.codeFontSize}px !important;
      line-height: ${codeSettings.codeLineHeight} !important;
    }
    .b3-typography pre,
    .b3-typography pre code {
      background-color: ${bg} !important;
      border: ${codeSettings.borderWidth}px solid ${codeSettings.borderColor} !important;
      border-radius: ${codeSettings.borderRadius}px !important;
    }
  `)
}

export function applyCodeBlockCollapse(
  enable: boolean,
  height: number,
): void {
  const existingStyle = document.getElementById("codeblock-collapse-style")
  if (existingStyle) {
    existingStyle.remove()
  }

  const existingScript = document.getElementById("codeblock-collapse-script")
  if (existingScript) {
    emitCustomEvent("codeblock-collapse-cleanup", undefined, { target: document })
    existingScript.remove()
  }

  if (!enable) {
    return
  }

  const style = document.createElement("style")
  style.id = "codeblock-collapse-style"
  style.innerHTML = `
    .code-block.code-block-collapse-wrapper {
      position: relative;
    }

    .code-block.code-block-collapse-wrapper .hljs {
      overflow-y: auto;
      overflow-x: hidden;
    }

    .code-block .code-collapse-bar {
      position: absolute;
      right: 8px;
      bottom: 8px;
      z-index: 2;
    }

    .code-block .code-collapse-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 24px;
      height: 24px;
      background: var(--b3-theme-surface);
      border: 1px solid var(--b3-border-color);
      border-radius: 4px;
      cursor: pointer;
      color: var(--b3-theme-on-surface);
      opacity: 0.85;
      transition: opacity .15s ease, background .15s ease;
    }

    .code-block .code-collapse-btn:hover {
      opacity: 1;
      background: var(--b3-theme-surface-variant);
    }

    .code-block .code-collapse-btn svg {
      width: 16px;
      height: 16px;
      fill: currentColor;
      transition: transform .2s ease;
    }

    .code-block .code-collapse-btn svg.collapsed {
      transform: rotate(180deg);
    }
  `
  document.head.appendChild(style)

  const script = document.createElement("script")
  script.id = "codeblock-collapse-script"
  script.innerHTML = `
    (function() {
      const codeMaxHeight = ${height};
      const scrollCleanupFns = [];

      function isMobile() {
        var ua = navigator.userAgent.toLowerCase();
        var mobileUA = /android|webos|iphone|ipad|ipod|blackberry|iemobile|opera mini|mobile|tablet/i.test(ua);
        var screenWidth = window.innerWidth <= 768;
        var hasTouchScreen = "ontouchstart" in window || navigator.maxTouchPoints > 0;
        var isSiyuanMobile = window._siyuan_mobile === true;
        return mobileUA || screenWidth || (hasTouchScreen && mobileUA) || isSiyuanMobile;
      }
      const mobile = isMobile();

      function addCodeExtends(codeBlocks) {
        if(codeBlocks.length === 0) return;
        codeBlocks.forEach(async codeBlock => {
          if(codeBlock.querySelector('.code-collapse-bar')) return;
          if(isCursorInCodeBlock(codeBlock)) return;
          const hljs = await whenElementExist(() => codeBlock.querySelector('.hljs'));
          if(!hljs || hljs.scrollHeight <= codeMaxHeight) return;

          codeBlock.classList.add('code-block-collapse-wrapper');
          codeBlock.classList.add('code-block-collapsed');
          hljs.style.maxHeight = codeMaxHeight + 'px';

          const bar = document.createElement('div');
          bar.className = 'code-collapse-bar protyle-custom';
          bar.contentEditable = 'false';
          bar.innerHTML = \`
            <button class=\"code-collapse-btn\" contenteditable=\"false\" aria-label=\"expand\">
              <svg class=\"collapsed\" viewBox=\"0 0 24 24\" xmlns=\"http://www.w3.org/2000/svg\">
                <path d=\"M7.41 8.59 12 13.17 16.59 8.59 18 10l-6 6-6-6z\"/>
              </svg>
            </button>
          \`;
          codeBlock.appendChild(bar);

          bar.querySelector('.code-collapse-btn').onclick = () => {
            const isCollapsed = codeBlock.classList.contains('code-block-collapsed');
            const svg = bar.querySelector('svg');
            if (isCollapsed) {
              codeBlock.classList.remove('code-block-collapsed');
              hljs.style.maxHeight = 'none';
              svg.classList.remove('collapsed');
            } else {
              codeBlock.classList.add('code-block-collapsed');
              hljs.style.maxHeight = codeMaxHeight + 'px';
              hljs.scrollTop = 0;
              svg.classList.add('collapsed');
            }
          };
        });
      }

      function isCursorInCodeBlock(codeBlock) {
        if(!codeBlock) return false;
        let cursorEl = getCursorElement();
        if(!cursorEl) return false;
        cursorEl = cursorEl.closest('.code-block');
        if(!cursorEl) return false;
        return cursorEl === codeBlock;
      }

      function getCursorElement() {
        const selection = window.getSelection();
        if (selection.rangeCount > 0) {
          const range = selection.getRangeAt(0);
          const startContainer = range.startContainer;
          const cursorElement = startContainer.nodeType === Node.TEXT_NODE
              ? startContainer.parentElement
              : startContainer;
          return cursorElement;
        }
        return null;
      }

      function whenElementExist(selector, timeout = 5000) {
        return new Promise(resolve => {
          const startTime = Date.now();
          const checkForElement = () => {
            let element = null;
            if (typeof selector === 'function') {
              element = selector();
            } else {
              element = document.querySelector(selector);
            }
            if (element) {
              resolve(element);
            } else if (Date.now() - startTime > timeout) {
              resolve(null);
            } else {
              requestAnimationFrame(checkForElement);
            }
          };
          checkForElement();
        });
      }

      function bindScroll(protyle) {
        const scrollContainer = mobile ? window : protyle.querySelector(".protyle-content");
        let debounceTimer;
        const scrollHandler = () => {
          clearTimeout(debounceTimer);
          debounceTimer = setTimeout(() => {
            addCodeExtends(protyle.querySelectorAll('.code-block'));
          }, 100);
        };
        scrollContainer.addEventListener('scroll', scrollHandler, { passive: true });
        scrollCleanupFns.push(() => scrollContainer.removeEventListener('scroll', scrollHandler));
      }

      function observeProtyleAddition(el, callback) {
        const config = { attributes: false, childList: true, subtree: true };
        const observer = new MutationObserver((mutationsList) => {
          mutationsList.forEach(mutation => {
            if (mutation.type === 'childList') {
              const protyles = Array.from(mutation.addedNodes).filter(node =>
                node.nodeType === Node.ELEMENT_NODE &&
                (node.classList.contains('protyle') || node.classList.contains('protyle-content'))
              );
              if (protyles.length > 0) {
                callback(protyles);
              }
            }
          });
        });
        observer.observe(el, config);
        return () => {
          observer.disconnect();
        };
      }

      function initCodeBlockCollapse() {
        whenElementExist('body').then(async el => {
          if(!el) return;
          let protyle;
          await whenElementExist(() => {
            protyle = el.querySelector('.protyle');
            return protyle && protyle?.dataset?.loading === 'finished';
          });
          if(!protyle) return;
          addCodeExtends(protyle.querySelectorAll('.code-block'));

          bindScroll(protyle);

          observeProtyleAddition(el, protyles => {
            protyles.forEach(async protyle => {
              if(!protyle.classList.contains('protyle')) {
                protyle = protyle.closest('.protyle');
              }
              addCodeExtends(protyle.querySelectorAll('.code-block'));
              bindScroll(protyle);
            });
          });
        });
      }

      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initCodeBlockCollapse);
      } else {
        initCodeBlockCollapse();
      }

      document.addEventListener('codeblock-collapse-cleanup', () => {
        scrollCleanupFns.forEach(fn => fn());
        scrollCleanupFns.length = 0;
      });
    })();
  `
  document.head.appendChild(script)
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
