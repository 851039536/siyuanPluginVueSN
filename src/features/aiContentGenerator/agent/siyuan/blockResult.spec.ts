import {
  describe,
  expect,
  it,
} from "vitest"
import { extractInsertedBlockIds } from "./blockResult"

describe("extractInsertedBlockIds", () => {
  it("优先 insert 动作，缺失时退回首个操作", () => {
    expect(extractInsertedBlockIds([
      {
        doOperations: [
          { action: "update", id: "u1" },
          { action: "insert", id: "i1" },
        ],
      },
    ])).toEqual(["i1"])

    expect(extractInsertedBlockIds([
      {
        doOperations: [{ action: "update", id: "u1" }],
      },
    ])).toEqual(["u1"])
  })

  it("按返回顺序收集并去重", () => {
    expect(extractInsertedBlockIds([
      { doOperations: [{ action: "insert", id: "i1" }] },
      { doOperations: [{ action: "insert", id: "i2" }] },
      { doOperations: [{ action: "insert", id: "i1" }] },
    ])).toEqual(["i1", "i2"])
  })

  it("空值与无 id 的项被跳过", () => {
    expect(extractInsertedBlockIds(null)).toEqual([])
    expect(extractInsertedBlockIds([])).toEqual([])
    expect(extractInsertedBlockIds([
      { doOperations: [] },
      {},
      { doOperations: [{ action: "insert" }] },
    ])).toEqual([])
  })
})
