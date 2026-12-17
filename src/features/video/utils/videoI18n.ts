/** 读取功能级 i18n 文案，支持 `{name}` 占位符。 */
export function videoT(
  plugin: unknown,
  key: string,
  vars?: Record<string, string | number>,
): string {
  const i18n = (plugin as { i18n?: { video?: Record<string, string> } } | null)?.i18n?.video
  let text = i18n?.[key] ?? key
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      text = text.replace(new RegExp(`\\{${k}\\}`, "g"), String(v))
    }
  }
  return text
}
