// 统计模块常量（颜色/块类型标签）

export const NOTEBOOK_COLORS = [
  "#3b82f6",
  "#22c55e",
  "#f59e0b",
  "#ef4444",
  "#8b5cf6",
  "#06b6d4",
  "#ec4899",
  "#f97316",
  "#84cc16",
  "#14b8a6",
  "#6366f1",
  "#e11d48",
  "#0ea5e9",
  "#a855f7",
  "#10b981",
]

// 块类型 → i18n 键（视图层渲染时查 i18n，数据层不存中文文案）
export const BLOCK_TYPE_LABELS: Record<string, string> = {
  d: "blockTypeD",
  p: "blockTypeP",
  h: "blockTypeH",
  l: "blockTypeL",
  i: "blockTypeI",
  c: "blockTypeC",
  t: "blockTypeT",
  b: "blockTypeB",
  html: "blockTypeHtml",
  query_embed: "blockTypeQueryEmbed",
  img: "blockTypeImg",
  audio: "blockTypeAudio",
  video: "blockTypeVideo",
  widget: "blockTypeWidget",
  iframe: "blockTypeIframe",
  super: "blockTypeSuper",
  s: "blockTypeSuper",
  m: "blockTypeM",
  av: "blockTypeAv",
  tag: "blockTypeTag",
}
