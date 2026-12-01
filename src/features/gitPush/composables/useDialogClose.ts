// gitPush 弹窗关闭辅助：Esc 关闭 / 遮罩点击关闭 / 可选 body 滚动锁的统一样板
//
// 历史问题：模块内多个弹窗各自手写「keydown Esc → emit("close") + onMounted/onUnmounted
// 注册注销」样板，busy 守卫与 capture 与否的差异散落各处易漏。本 composable 收敛为单一入口。
// 两种接入形态：常驻组件按 visible 开关注销（FileDetailModal）；v-if 控制的弹窗省略 visible，
// 挂载即视为可见。需要 capture 阶段拦截或处理 Esc 以外按键的弹窗（CommitFileDiffDialog）
// 不适用本 composable，仍保留自写监听。
//
// 与 useDialogKeyboard 的分工：那个只管根节点聚焦（让 @keydown 能捕获），本 composable 管
// document 层监听的关闭行为（Teleport 到 body 的弹窗事件不在根节点冒泡路径上）。
// 两者可叠加使用，互不冲突。
import type { Ref } from "vue"
import { onBeforeUnmount, onMounted, watch } from "vue"

// 模块级滚动锁计数：多个弹窗同时开启时，只有最后一个释放才恢复宿主原有的 overflow
let bodyLockCount = 0
let prevBodyOverflow = ""

export interface UseDialogCloseOptions {
  /**
   * 弹窗是否可见（true 时才注册监听；变为 false 注销，避免常驻回调）。
   * 省略表示「组件挂载即可见」——适用于父层用 v-if 控制开合的弹窗。
   */
  visible?: Ref<boolean>
  /** 请求关闭回调（Esc / 遮罩点击统一走这里，由调用方决定 emit close 或忽略） */
  onClose: () => void
  /** busy 时忽略关闭请求（防止操作进行中误关；默认无守卫） */
  busy?: Ref<boolean>
  /** 可选：打开期间锁定 body 滚动（遮罩层下背景不跟随滚动） */
  lockBodyScroll?: boolean
}

/**
 * 注册弹窗关闭行为（Esc + 可选遮罩滚动锁）。在组件 setup 中调用一次即可。
 * 返回 onMaskClick 供遮罩元素 @click 绑定（busy 守卫与 Esc 共用）。
 */
export function useDialogClose(options: UseDialogCloseOptions): { onMaskClick: () => void } {
  const { visible, onClose, busy, lockBodyScroll } = options
  // 本实例是否已持有滚动锁：可见性来回切换时避免重复计数/误减别的弹窗的锁
  let locked = false

  function guardedClose() {
    if (busy?.value) return
    onClose()
  }

  function onKeydown(e: KeyboardEvent) {
    if (e.key === "Escape") guardedClose()
  }

  function onMaskClick() {
    guardedClose()
  }

  /** 打开/关闭滚动锁（计数制：避免覆盖宿主既有 overflow，也避免嵌套弹窗互相解锁） */
  function applyLock(next: boolean) {
    if (!lockBodyScroll || locked === next) return
    locked = next
    if (next) {
      if (bodyLockCount++ === 0) {
        prevBodyOverflow = document.body.style.overflow
        document.body.style.overflow = "hidden"
      }
      return
    }
    if (--bodyLockCount === 0) document.body.style.overflow = prevBodyOverflow
  }

  function bind() {
    document.addEventListener("keydown", onKeydown)
    applyLock(true)
  }

  function unbind() {
    document.removeEventListener("keydown", onKeydown)
    applyLock(false)
  }

  if (visible) {
    watch(visible, (v) => {
      if (v) bind()
      else unbind()
    }, { immediate: true })
  } else {
    onMounted(bind)
  }

  onBeforeUnmount(unbind)

  return { onMaskClick }
}
