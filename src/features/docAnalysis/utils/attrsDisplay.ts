/**
 * 文档分析功能 - 属性表格展示模型（纯函数，便于单测）
 */
import type { AttrDisplayItem } from "../types/index"

/** 核心属性中文标签（其余键原样展示） */
const ATTR_LABELS: Record<string, string> = {
  id: "ID",
  type: "类型",
  title: "标题",
  alias: "别名",
  memo: "备注",
  bookmark: "书签",
  tags: "标签",
  icon: "图标",
  updated: "更新时间",
  created: "创建时间",
}

const CORE_ATTRS = new Set(Object.keys(ATTR_LABELS))

/** 支持一键复制的属性键 */
export const COPYABLE_ATTR_KEYS = new Set(["id", "title", "alias", "memo", "bookmark"])

/** 平台 YAML 配置项：custom-<platform>-yaml */
function isYamlKey(key: string): boolean {
  return key.startsWith("custom-") && key.endsWith("-yaml")
}

/** 由原始属性表构建展示项（核心属性优先，其余保持原顺序） */
export function buildAttrDisplayItems(attrs: Record<string, string> | null): AttrDisplayItem[] {
  if (!attrs) return []

  const sortedKeys = Object.keys(attrs).sort((a, b) => {
    const aCore = CORE_ATTRS.has(a) ? 0 : 1
    const bCore = CORE_ATTRS.has(b) ? 0 : 1
    return aCore - bCore
  })

  return sortedKeys.map((key) => {
    const yaml = isYamlKey(key)
    let label = ATTR_LABELS[key] ?? key
    if (yaml) {
      // custom-csdn-yaml -> CSDN 配置
      const platformName = key.replace(/^custom-/, "").replace(/-yaml$/, "")
      label = `${platformName} 配置`
    }
    return { key, label, value: attrs[key], isYaml: yaml }
  })
}
