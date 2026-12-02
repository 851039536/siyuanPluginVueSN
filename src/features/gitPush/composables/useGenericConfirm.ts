/**
 * 通用确认弹窗状态机
 *
 * 从 index.vue 抽出；只依赖 Vue 的 ref，不需要 DOM，可在 Node 环境单测。
 */
import { ref } from "vue"

export interface ConfirmState {
  visible: boolean
  title: string
  message: string
  confirmText?: string
  onConfirm: () => void
}

/** 返回弹窗状态与三个操作；确认回调执行后自动关闭 */
export function useGenericConfirm() {
  const genericConfirm = ref<ConfirmState>({
    visible: false,
    title: "",
    message: "",
    onConfirm: () => {},
  })

  /** 打开确认弹窗 */
  function showConfirm(title: string, message: string, onConfirm: () => void, confirmText?: string): void {
    genericConfirm.value = { visible: true, title, message, onConfirm, confirmText }
  }

  /** 执行确认回调并关闭 */
  function doGenericConfirm(): void {
    genericConfirm.value.onConfirm()
    genericConfirm.value.visible = false
  }

  /** 取消（不执行回调） */
  function cancelGenericConfirm(): void {
    genericConfirm.value.visible = false
  }

  return { genericConfirm, showConfirm, doGenericConfirm, cancelGenericConfirm }
}
