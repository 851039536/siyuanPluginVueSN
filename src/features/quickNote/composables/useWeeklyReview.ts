/**
 * 速记功能 — 每周复盘 composable
 * 周切换纯派生模型：按 weekOffset（0=本周，递增为历史周）从待办 doneAt 实时回溯
 * 任意周的完成数/环比/日均/优先级分布/项目精力分布，无快照存储；
 * 卡点汇总为实时状态（blockers 无历史时间线），仅展示当前快照
 */
import type { Ref } from "vue"
import type {
  ProjectItem,
  TodoItem,
  TodoPriority,
} from "../types"
import type { ChartData } from "@/components/chart.types"
import {
  computed,
  ref,
} from "vue"
import {
  getWeekStart,
  WEEK_MS,
} from "../pureUtils"
import {
  PRIORITY_META,
  STATUS_META,
} from "../types"

/** 卡点汇总条目 */
export interface BlockSummary {
  projectId: string
  projectName: string
  blocker: string
}

/** 历史回溯周数上限（weekOffset 最大值：本周 + 最多回溯 7 周） */
const MAX_HISTORY_WEEKS = 7

/** useWeeklyReview 返回结构（供子组件 props 类型引用） */
export type ReviewApi = ReturnType<typeof useWeeklyReview>

export function useWeeklyReview(
  todosRef: Ref<TodoItem[]>,
  projectsRef: Ref<ProjectItem[]>,
) {
  /** 当前时刻基准（refreshNow 在进入复盘 Tab 时校准，防止面板常驻跨天后周界过期） */
  const now = ref(Date.now())

  /** 周偏移：0 = 本周，1 = 上周 … 最大 MAX_HISTORY_WEEKS */
  const weekOffset = ref(0)

  /** 校准当前时刻基准（周界随真实日期漂移），进入复盘 Tab 时调用 */
  const refreshNow = () => {
    now.value = Date.now()
  }

  /** 选中周的周一零点（含） */
  const weekStart = computed(() => getWeekStart(weekOffset.value, now.value))

  /** 选中周的结束边界（下一周一零点，不含） */
  const weekEnd = computed(() => weekStart.value + WEEK_MS)

  /** 选中周完成的事项（doneAt 落在 [weekStart, weekEnd) 区间） */
  const completedInRange = computed(() =>
    todosRef.value.filter((t) => t.done && t.doneAt && t.doneAt >= weekStart.value && t.doneAt < weekEnd.value),
  )

  /** 选中周完成事项总数 */
  const weekTotal = computed(() => completedInRange.value.length)

  /** 上一周完成事项总数（环比对比基准） */
  const prevWeekTotal = computed(() => {
    const prevEnd = weekStart.value
    const prevStart = prevEnd - WEEK_MS
    return todosRef.value.filter((t) => {
      if (!t.done || !t.doneAt) return false
      return t.doneAt >= prevStart && t.doneAt < prevEnd
    }).length
  })

  /** 环比趋势：选中周完成数 - 上周完成数（正=上升，负=下降，0=持平） */
  const trend = computed(() => weekTotal.value - prevWeekTotal.value)

  /** 日均完成数（保留 1 位小数） */
  const weekAvg = computed(() => Math.round((weekTotal.value / 7) * 10) / 10)

  /** 选中周完成事项的优先级计数（单次遍历，供环形图复用） */
  const priorityCounts = computed<Record<TodoPriority, number>>(() => {
    const counts: Record<TodoPriority, number> = {
      urgent: 0,
      high: 0,
      medium: 0,
      low: 0,
    }
    for (const todo of completedInRange.value) {
      counts[todo.priority] += 1
    }
    return counts
  })

  /** 优先级分布（环形图数据）：选中周各优先级完成数 */
  const priorityDistribution = computed<ChartData[]>(() => {
    const priorities = Object.keys(PRIORITY_META) as TodoPriority[]
    return priorities.map((priority) => ({
      label: priority, // 由图表层经 i18n 转文案
      value: priorityCounts.value[priority],
      color: PRIORITY_META[priority].color,
    }))
  })

  /** 选中周完成事项的项目计数（单次遍历，供条形图复用） */
  const completedByProject = computed(() => {
    const counts = new Map<string, number>()
    for (const todo of completedInRange.value) {
      if (!todo.projectId) continue
      counts.set(todo.projectId, (counts.get(todo.projectId) ?? 0) + 1)
    }
    return counts
  })

  /** 项目精力分布（条形图数据）：选中周各项目关联待办完成数 */
  const projectEffort = computed<ChartData[]>(() => {
    return projectsRef.value.map((proj) => ({
      label: proj.name,
      value: completedByProject.value.get(proj.id) ?? 0,
      color: STATUS_META[proj.status]?.color ?? STATUS_META.active.color,
    }))
  })

  /** 卡点汇总清单：所有有卡点描述的项目（实时状态，无历史） */
  const blockSummary = computed<BlockSummary[]>(() =>
    projectsRef.value
      .filter((p) => p.blockers && p.blockers.trim())
      .map((p) => ({
        projectId: p.id,
        projectName: p.name,
        blocker: p.blockers,
      })),
  )

  return {
    weekOffset,
    maxWeekOffset: MAX_HISTORY_WEEKS,
    weekStart,
    weekEnd,
    weekTotal,
    trend,
    weekAvg,
    priorityDistribution,
    projectEffort,
    blockSummary,
    refreshNow,
  }
}
