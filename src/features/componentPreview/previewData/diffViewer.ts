/** 组件预览清单 — DiffViewer：只读文本差异与统一/分栏切换。 */
import type { PreviewGroup } from "../types"
import DiffViewer from "@/components/DiffViewer.vue"

export const diffViewerPreviewGroups: PreviewGroup[] = [{
  id: "diff-viewer",
  component: DiffViewer,
  name: "DiffViewer",
  summary: "只读文本差异查看器：统一/分栏切换、增删统计、明暗主题适配；支持紧凑统计模式",
  importCode: "import DiffViewer from \"@/components/DiffViewer.vue\"",
  examples: [{
    title: "默认合并视图",
    props: {
      beforeText: "第一段原文。\n第二段将在这里修改。",
      afterText: "第一段原文。\n第二段已经修改完成。",
      title: "正文差异",
    },
    code: "<DiffViewer :before-text=\"before\" :after-text=\"after\" title=\"正文差异\" />",
  }, {
    title: "直接显示分栏",
    props: {
      beforeText: "旧内容",
      afterText: "新内容",
      initialMode: "split",
    },
    code: "<DiffViewer :before-text=\"before\" :after-text=\"after\" initial-mode=\"split\" />",
  }],
}]
