/**
 * 速记功能 — Tab 定义
 * 四个 Tab 的 key 与 i18n 标签键在此集中声明，面板壳与 Tab 栏共用同一份清单
 */
import type { QuickNoteI18n } from "./i18n"

/** Tab 键（顺序即渲染顺序） */
export type QuickNoteTabKey = "todo" | "inspiration" | "project" | "review"

/** Tab 定义：key + i18n 标签键 */
export interface QuickNoteTabDef {
  key: QuickNoteTabKey
  labelKey: keyof QuickNoteI18n
}

/** 四个 Tab 的单一数据源 */
export const QUICK_NOTE_TABS: QuickNoteTabDef[] = [
  {
    key: "todo",
    labelKey: "tabTodo",
  },
  {
    key: "inspiration",
    labelKey: "tabInspiration",
  },
  {
    key: "project",
    labelKey: "tabProject",
  },
  {
    key: "review",
    labelKey: "tabReview",
  },
]
