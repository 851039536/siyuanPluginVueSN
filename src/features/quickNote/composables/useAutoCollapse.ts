/**
 * 速记功能 — 表单次要字段展开/收起
 * 三个新增表单（待办 / 灵感 / 项目）共用：聚焦或编辑态展开，焦点离开且内容为空时回到单行态
 */
import type { Ref } from "vue"
import { ref } from "vue"

export interface AutoCollapseApi {
  /** 次要字段（优先级/日期/项目、标签、状态/进度等）是否展开 */
  expanded: Ref<boolean>
  /** 绑定表单根节点（模板 `:ref="setFormRef"`，供失焦判定焦点是否仍在表单内） */
  setFormRef: (el: unknown) => void
  /** 强制展开（编辑态回填时调用） */
  expand: () => void
  /** 失焦收起：焦点仍在表单内或已有内容时不收起，避免输入丢失 */
  handleBlurCollapse: (event: FocusEvent) => void
}

/**
 * @param hasContent 表单主输入是否已有内容（由调用方提供，用于「空表单才收起」判定）
 */
export function useAutoCollapse(hasContent: () => boolean): AutoCollapseApi {
  const expanded = ref(false)
  const formRef = ref<HTMLElement | null>(null)

  const setFormRef = (el: unknown): void => {
    formRef.value = (el as HTMLElement | null) ?? null
  }

  const expand = (): void => {
    expanded.value = true
  }

  const handleBlurCollapse = (event: FocusEvent): void => {
    const next = event.relatedTarget as Node | null
    if (next && formRef.value?.contains(next)) return
    if (!hasContent()) expanded.value = false
  }

  return {
    expanded,
    setFormRef,
    expand,
    handleBlurCollapse,
  }
}
