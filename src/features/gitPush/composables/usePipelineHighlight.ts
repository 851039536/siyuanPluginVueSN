// 流水线联动高亮：卡片内 lane 与 Dock 中的同一条 lane 悬停互亮，帮助定位操作归属
import type { InjectionKey, Ref } from "vue"
import { inject, ref } from "vue"

/** 根组件提供的联动状态；未提供时组件退化为无联动 */
export interface PipelineHighlight {
  /** 当前悬停 / 聚焦的 lane 键（空串 = 无） */
  focused: Ref<string>
  focus: (key: string) => void
  /** 只在仍是自己时清除：快速移出不能把后进入的 lane 一起清掉 */
  blur: (key: string) => void
}

export const PIPELINE_HIGHLIGHT_KEY: InjectionKey<PipelineHighlight> = Symbol("gitPushPipelineHighlight")

const NOOP: PipelineHighlight = {
  focused: ref(""),
  focus: () => undefined,
  blur: () => undefined,
}

/** 注入联动高亮状态；组件脱离根组件单独渲染时按无联动处理 */
export function usePipelineHighlight(): PipelineHighlight {
  return inject(PIPELINE_HIGHLIGHT_KEY, NOOP)
}
