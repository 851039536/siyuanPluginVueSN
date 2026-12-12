// AI 生成消息自动同步到本地输入（消除 WorkingTreePanel + StashSection 重复 watch 模式）
import type { Ref } from "vue"
import { watch } from "vue"

/**
 * 监听 AI 生成的消息，有值时自动填入目标输入。
 *
 * 两个刻意的取舍（都对应真实踩过的坑）：
 * - **不做 immediate**：生成结果残留在父层状态里，面板重挂载（切页签 / 折卡片）时立即同步
 *   会用旧结果覆盖用户已编辑的草稿；提交成功后草稿被清空，也会被旧消息重新填回。
 *   生成只可能从已挂载的面板触发，因此「挂载即同步」没有实际收益。
 * - **支持 version**：文本相同（同一改动重复点生成）时按文本 watch 不触发，用户会以为按钮没反应；
 *   父层每次生成递增序号，序号变化即写入。
 *
 * @param msg 生成结果文本（空串表示无结果：无改动 / 失败 / 生成中，均不回填）
 * @param target 目标输入（提交信息草稿等）
 * @param version 生成序号；省略时退化为「文本变化即写入」
 */
export function useGeneratedMsgSync(msg: Ref<string>, target: Ref<string>, version?: Ref<number>) {
  watch(version ?? msg, () => {
    if (msg.value) target.value = msg.value
  })
}
