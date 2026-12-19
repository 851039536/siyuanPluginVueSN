const STYLE_ID = "general-settings-owned-styles"
const sections = new Map<string, string>()

function flush(): void {
  let style = document.getElementById(STYLE_ID) as HTMLStyleElement | null
  if (sections.size === 0) {
    style?.remove()
    return
  }
  if (!style) {
    style = document.createElement("style")
    style.id = STYLE_ID
    style.dataset.plugin = "general-settings"
    document.head.appendChild(style)
  }
  style.textContent = Array.from(sections.values()).filter(Boolean).join("\n")
}

/** 同一模块只保留一段 CSS，所有纯样式模块共用插件自有的一个样式节点。 */
export function setGeneralSettingsCss(section: string, css: string): void {
  if (css) sections.set(section, css)
  else sections.delete(section)
  flush()
}

export function clearGeneralSettingsCss(): void {
  sections.clear()
  document.getElementById(STYLE_ID)?.remove()
}
