// 提交图 lane 分配单测：线性、分叉合并、octopus、父提交先被占位、窗口截断与坏数据。
import { describe, expect, it } from "vitest"
import { assignGraphLanes } from "./graphLanes"

describe("assignGraphLanes", () => {
  it("空输入返回空布局", () => {
    expect(assignGraphLanes([])).toEqual({ rows: [], laneCount: 0 })
  })

  it("线性历史：全部落在 0 列，首行是尖端", () => {
    const { rows, laneCount } = assignGraphLanes([
      { hash: "C", parents: ["B"] },
      { hash: "B", parents: ["A"] },
      { hash: "A", parents: [] },
    ])

    expect(laneCount).toBe(1)
    expect(rows.map((r) => ({ lane: r.lane, incoming: r.incoming, through: r.through }))).toEqual([
      { lane: 0, incoming: false, through: [] },
      { lane: 0, incoming: true, through: [] },
      { lane: 0, incoming: true, through: [] },
    ])
    expect(rows[0].links).toEqual([{ to: 0 }])
    // 根提交没有父：节点列到此为止，下方不再有线
    expect(rows[2].links).toEqual([])
  })

  it("合并提交：首父直下，次父另起一列；两列在各自分支行贯通", () => {
    const { rows, laneCount } = assignGraphLanes([
      { hash: "M", parents: ["A", "B"] },
      { hash: "A", parents: ["R"] },
      { hash: "B", parents: ["R"] },
      { hash: "R", parents: [] },
    ])

    expect(laneCount).toBe(2)
    // 合并提交把 A/B 分配到 0/1 列
    expect(rows[0]).toMatchObject({ lane: 0, incoming: false, through: [] })
    expect(rows[0].links).toEqual([{ to: 0 }, { to: 1 }])
    // A 在 0 列，B 仍在 1 列等它自己的提交 → 1 列贯通
    expect(rows[1]).toMatchObject({ lane: 0, incoming: true, through: [1] })
    // B 在 1 列；父 R 已被 A 占在 0 列，直接汇入 0 列（1 列到此收束），0 列继续贯通
    expect(rows[2]).toMatchObject({ lane: 1, incoming: true, through: [0] })
    expect(rows[2].links).toEqual([{ to: 0 }])
    // R 回到 0 列
    expect(rows[3]).toMatchObject({ lane: 0, incoming: true, through: [] })
  })

  it("octopus 合并：三个父提交各占一列", () => {
    const { rows, laneCount } = assignGraphLanes([
      { hash: "M", parents: ["A", "B", "C"] },
      { hash: "A", parents: ["R"] },
      { hash: "B", parents: ["R"] },
      { hash: "C", parents: ["R"] },
      { hash: "R", parents: [] },
    ])

    expect(laneCount).toBe(3)
    expect(rows[0].links).toEqual([{ to: 0 }, { to: 1 }, { to: 2 }])
    // A 行：1、2 列仍各自等待 B/C
    expect(rows[1].through).toEqual([1, 2])
    // B 行：0 列（等 R）与 2 列（等 C）都是贯通线
    expect(rows[2]).toMatchObject({ lane: 1, through: [0, 2] })
    expect(rows[2].links).toEqual([{ to: 0 }])
    expect(rows[3]).toMatchObject({ lane: 2, through: [0] })
    expect(rows[3].links).toEqual([{ to: 0 }])
  })

  it("父提交先被别的子提交占位：后到的子提交直接汇入已有列", () => {
    const { rows } = assignGraphLanes([
      { hash: "M", parents: ["A", "B"] },
      { hash: "A", parents: ["C"] },
      { hash: "B", parents: ["C"] },
      { hash: "C", parents: ["D"] },
      { hash: "D", parents: [] },
    ])

    // B 在 1 列，但父 C 已被 A 占在 0 列 → 斜线汇入 0 列，1 列不再向下
    expect(rows[2]).toMatchObject({ lane: 1, incoming: true, through: [0] })
    expect(rows[2].links).toEqual([{ to: 0 }])
    expect(rows[3]).toMatchObject({ lane: 0, incoming: true })
  })

  it("父提交不在当前窗口：保留一列并画出继续向下的线", () => {
    const { rows, laneCount } = assignGraphLanes([
      { hash: "A", parents: ["Z"] },
    ])

    // Z 未加载：0 列被占位，行尾仍有连线 → 分页继续时下面的行会接上
    expect(laneCount).toBe(1)
    expect(rows[0].links).toEqual([{ to: 0 }])
  })

  it("根提交（parents 缺失或为空）不产生连线", () => {
    const { rows } = assignGraphLanes([
      { hash: "A", parents: [] },
      { hash: "B", parents: [] },
    ])

    expect(rows.every((r) => r.links.length === 0)).toBe(true)
    expect(rows.every((r) => r.through.length === 0)).toBe(true)
  })

  it("重复与空父 hash 被去重，只画一条连线", () => {
    const { rows } = assignGraphLanes([
      { hash: "A", parents: ["R", "R", ""] },
      { hash: "R", parents: [] },
    ])

    expect(rows[0].links).toEqual([{ to: 0 }])
    expect(rows[0].laneCount).toBe(1)
  })
})
