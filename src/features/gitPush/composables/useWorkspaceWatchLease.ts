// 项目卡片 → 根监听租约的信号桥（不自己创建 watcher）。
//
// 「轮询可见」是过滤后的整个列表，「值得常驻根监听」只是其中极小一部分：
// 展开的卡片始终优先，其余只取当前与视口相交者。真正裁剪到上限和创建/关闭句柄
// 仍由 useGitProbe 负责，组件只报告自己的观察结果。
import type { ComputedRef, InjectionKey, Ref } from "vue"
import { computed, inject, onScopeDispose, provide, ref } from "vue"

interface LeaseReporter {
  reportViewport: (projectId: string, intersecting: boolean) => void
  reportPinned: (projectId: string, pinned: boolean) => void
  /** 把所有卡片的观察挂到同一个 IntersectionObserver 上；返回 false 表示环境无 observer。 */
  observeViewport: (projectId: string, element: Element) => boolean
  releaseViewport: (projectId: string) => void
}

const WORKSPACE_WATCH_LEASE_KEY: InjectionKey<LeaseReporter> = Symbol("gitPushWorkspaceWatchLease")

/** 根提供者同时拿到原始集合与「展开优先」的有序候选。 */
export interface WorkspaceWatchLeaseState extends LeaseReporter {
  /** 当前与视口相交的项目（按最近进入视口的顺序） */
  viewportIds: Ref<ReadonlySet<string>>
  /** 手风琴模式下当前展开的项目；详细布局不把全部卡片都算成常驻展开项 */
  pinnedIds: Ref<ReadonlySet<string>>
  /** 给探测层的有序候选：pinned 在前，viewport 去重后随后 */
  candidates: ComputedRef<string[]>
}

function updateSet(
  target: Ref<ReadonlySet<string>>,
  projectId: string,
  active: boolean,
): void {
  if (!projectId) return
  const had = target.value.has(projectId)
  if (active && had) {
    // 重新进入视口时移到末尾，作为最近可见者优先占槽位
    const next = new Set(target.value)
    next.delete(projectId)
    next.add(projectId)
    target.value = next
    return
  }
  if (active === had) return
  const next = new Set(target.value)
  if (active) next.add(projectId)
  else next.delete(projectId)
  target.value = next
}

/** 由 gitPush 根组件在 setup 中调用一次。 */
export function provideWorkspaceWatchLeases(): WorkspaceWatchLeaseState {
  const viewportIds = ref<ReadonlySet<string>>(new Set<string>())
  const pinnedIds = ref<ReadonlySet<string>>(new Set<string>())
  const elementsByProject = new Map<string, Element>()
  const projectsByElement = new Map<Element, string>()
  let viewportObserver: IntersectionObserver | null = null

  function ensureViewportObserver(): IntersectionObserver | null {
    if (typeof IntersectionObserver === "undefined") return null
    if (!viewportObserver) {
      viewportObserver = new IntersectionObserver((entries) => {
        for (const entry of entries) {
          const projectId = projectsByElement.get(entry.target)
          if (projectId) updateSet(viewportIds, projectId, entry.isIntersecting)
        }
      }, { threshold: 0 })
    }
    return viewportObserver
  }

  const releaseViewport = (projectId: string): void => {
    const element = elementsByProject.get(projectId)
    if (!element) return
    elementsByProject.delete(projectId)
    projectsByElement.delete(element)
    viewportObserver?.unobserve(element)
    updateSet(viewportIds, projectId, false)
  }

  const state: WorkspaceWatchLeaseState = {
    viewportIds,
    pinnedIds,
    candidates: computed(() => {
      const ordered = [...pinnedIds.value]
      for (const id of viewportIds.value) if (!pinnedIds.value.has(id)) ordered.push(id)
      return ordered
    }),
    reportViewport(projectId, intersecting) {
      updateSet(viewportIds, projectId, intersecting)
    },
    reportPinned(projectId, pinned) {
      updateSet(pinnedIds, projectId, pinned)
    },
    observeViewport(projectId, element) {
      const observer = ensureViewportObserver()
      if (!observer) return false
      releaseViewport(projectId)
      elementsByProject.set(projectId, element)
      projectsByElement.set(element, projectId)
      observer.observe(element)
      return true
    },
    releaseViewport,
  }
  provide(WORKSPACE_WATCH_LEASE_KEY, state)
  // 卡片逐个卸载会 release；这里只是防止根组件异常销毁后仍留着 DOM 引用。
  onScopeDispose(() => {
    viewportObserver?.disconnect()
    viewportObserver = null
    elementsByProject.clear()
    projectsByElement.clear()
  })
  return state
}

/** 卡片注入；独立挂载（没有 gitPush 根提供者）时返回 null，不创建任何监听。 */
export function useWorkspaceWatchLease(): LeaseReporter | null {
  return inject(WORKSPACE_WATCH_LEASE_KEY, null)
}
