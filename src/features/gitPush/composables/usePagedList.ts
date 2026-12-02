// gitPush 本地分页 composable（提交分析等分页列表共用）
import type { Ref } from "vue"
import { computed, ref, watch } from "vue"

/** 分页选项 */
export interface UsePagedListOptions {
  /**
   * 数据源换成新数组时是否回到首页（默认 true）。
   *
   * 默认开启是因为绝大多数列表「换了结果集」就该从第一页看起（重新分析、换搜索词、换项目）。
   * 树/文件列表这类会因为「展开折叠、暂存后重排」换数组、但用户不想丢进度的场景应显式关掉。
   */
  resetOnSourceChange?: boolean
}

/**
 * 本地分页：可见条数累加 + 切片，不引入额外请求。
 *
 * `source` 只比较数组引用（浅 watch）：上游用 computed 产出新数组即可触发重置，
 * 原地 push/splice 同一数组不会触发 —— 这与原先各调用方手写 `watch(source, reset)` 的口径一致。
 */
export function usePagedList<T>(source: Ref<T[]>, pageSize = 50, options: UsePagedListOptions = {}) {
  const { resetOnSourceChange = true } = options

  /** 当前可见条数（每次 loadMore 累加 pageSize） */
  const visibleCount = ref(pageSize)

  /** 分页切片 */
  const paged = computed(() => source.value.slice(0, visibleCount.value))

  /** 是否还有更多未展示 */
  const hasMore = computed(() => visibleCount.value < source.value.length)

  /** 加载下一页 */
  function loadMore() {
    visibleCount.value += pageSize
  }

  /** 重置到首页 */
  function reset() {
    visibleCount.value = pageSize
  }

  if (resetOnSourceChange) watch(source, reset)

  return { visibleCount, paged, hasMore, loadMore, reset }
}
