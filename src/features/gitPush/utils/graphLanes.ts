// 提交图 lane 分配（纯函数）
//
// 输入按 UI 显示顺序（git log 默认顺序：子提交一定在上、父提交在下）。
// 只对「当前已加载的窗口」分配 lane：窗口外的父提交不会出现，会表现为继续向下的线，
// 这是分页加载的正确表现，不是缺陷。
//
// 算法：维护 lanes[i] = 该列正在等待出现的提交 hash。
// 逐行处理：
//   · 找出等待当前 hash 的列（正常情况下至多 1 列，防御坏数据时取第一个）；
//   · 首父沿用节点列，其余父各占一列（已被别的子提交占位的父直接复用该列）；
//   · 其余仍有等待者的列在本行贯通。
//
// 之所以不改 `git log --topo-order`：默认顺序已保证「父提交不会先于子提交出现」，
// lane 只需要这个性质；换成 topo-order 会改变现有 LOG 面板的排列，收益为零。

/** 单行提交图绘制的列宽（px）：与行高同量级，过宽会挤占提交信息 */
export const GRAPH_LANE_WIDTH = 10

/**
 * 单行最多绘制的列数。
 * 合并密集仓库的 lane 数可能远超卡片宽度；超出部分在渲染时压到最后一列，
 * 宁可局部重叠也不横向滚动（滚动会让每行各自错位，反而更难读）。
 */
export const GRAPH_MAX_LANES = 8

export interface GraphCommitInput {
  hash: string
  /** 父提交 hash；根提交或数据缺失时为空数组 */
  parents: string[]
}

export interface GraphLink {
  /** 父提交占用的 lane */
  to: number
}

export interface GraphRow {
  hash: string
  /** 节点所在 lane */
  lane: number
  /** 上方是否有线接入节点（false = 提交图的「尖端」） */
  incoming: boolean
  /** 本行贯通到下方的其他 lane（不含节点 lane） */
  through: number[]
  /** 节点到父提交的连线（首父通常为直下） */
  links: GraphLink[]
  /** 处理完本行后占用的列数（仅供调试与断言，渲染统一用全局 laneCount） */
  laneCount: number
}

export interface GraphLayout {
  rows: GraphRow[]
  /** 整个窗口的最大列数，供组件统一每行 SVG 宽度 */
  laneCount: number
}

/**
 * 为提交序列分配 lane。
 *
 * @param commits 按显示顺序排列的提交（子在上、父在下）；`parents` 允许缺失
 * @returns 每行的 lane / 连线，以及全局列数
 */
export function assignGraphLanes(commits: GraphCommitInput[]): GraphLayout {
  const lanes: Array<string | null> = []
  const rows: GraphRow[] = []
  let laneCount = 0

  for (const commit of commits) {
    // 本行处理前的占位快照：贯通线必须「上方有、下方也有」，
    // 只看处理后的 lanes 会把本行新开的分支列误判成贯通线
    const before = lanes.slice()

    let lane = lanes.indexOf(commit.hash)
    const incoming = lane >= 0
    if (!incoming) {
      lane = lanes.indexOf(null)
      if (lane < 0) {
        lane = lanes.length
        lanes.push(null)
      }
    } else {
      // 节点列清空后按父提交重新占用：根提交不再占列。
      // 同 hash 多处占位（坏数据）一并清掉，避免下方留下永远等不到的幽灵列
      lanes.forEach((waiting, i) => {
        if (waiting === commit.hash) lanes[i] = null
      })
    }

    // 父提交去重：git 不会产生重复父，这里只防御索引/缓存里的坏数据
    const parents: string[] = []
    for (const p of commit.parents ?? []) {
      if (p && !parents.includes(p)) parents.push(p)
    }

    const links: GraphLink[] = []
    for (let i = 0; i < parents.length; i++) {
      const parent = parents[i]
      let target = lanes.indexOf(parent)
      if (target < 0) {
        // 首父优先沿用节点列（图上的直下主干）；被别的分支先占位时改用空列
        if (i === 0 && lanes[lane] === null) {
          target = lane
        } else {
          target = lanes.indexOf(null)
          if (target < 0) {
            target = lanes.length
            lanes.push(null)
          }
        }
        lanes[target] = parent
      }
      links.push({ to: target })
    }

    const through: number[] = []
    for (let i = 0; i < before.length; i++) {
      if (i !== lane && before[i] !== null && lanes[i] !== null) through.push(i)
    }

    if (lanes.length > laneCount) laneCount = lanes.length
    rows.push({
      hash: commit.hash,
      lane,
      incoming,
      through,
      links,
      laneCount: lanes.length,
    })
  }

  return { rows, laneCount }
}
