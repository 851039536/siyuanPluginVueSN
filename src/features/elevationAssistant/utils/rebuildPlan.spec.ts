import type { ElevationTool, ShortcutRecord } from "../types"
import {
  describe,
  expect,
  it,
} from "vitest"
import { planShortcutRebuild } from "./rebuildPlan"

function shortcut(path: string, location: ShortcutRecord["location"] = "desktop"): ShortcutRecord {
  return {
    path,
    location,
    runAsAdmin: false,
    createdAt: 1,
  }
}

function tool(id: string, shortcuts: ShortcutRecord[] = []): ElevationTool {
  return {
    id,
    name: id,
    path: `C:\\Tools\\${id}.exe`,
    args: "",
    workingDir: "C:\\Tools",
    requireAdmin: false,
    shortcuts,
    createdAt: 1,
    updatedAt: 1,
  }
}

describe("planShortcutRebuild", () => {
  it("同名同路径无需确认；改名后磁盘存在/其他工具占用需要确认", () => {
    const mine = tool("a", [shortcut("C:\\Desktop\\old.lnk")])
    const other = tool("b", [shortcut("C:\\Desktop\\taken.lnk")])
    const same = planShortcutRebuild({
      records: mine.shortcuts,
      fileName: "old",
      toolId: "a",
      tools: [mine, other],
    })
    expect(same.items[0]).toMatchObject({
      samePath: true,
      needsConfirm: false,
    })
    expect(same.conflicts).toHaveLength(0)

    const disk = planShortcutRebuild({
      records: mine.shortcuts,
      fileName: "existing",
      toolId: "a",
      tools: [mine],
      existingPaths: new Set(["c:\\desktop\\existing.lnk"]),
    })
    expect(disk.items[0].needsConfirm).toBe(true)
    expect(disk.conflicts[0].nextPath).toBe("C:\\Desktop\\existing.lnk")

    const owned = planShortcutRebuild({
      records: mine.shortcuts,
      fileName: "taken",
      toolId: "a",
      tools: [mine, other],
    })
    expect(owned.items[0].ownedByOtherToolId).toBe("b")
    expect(owned.conflicts).toHaveLength(1)
  })

  it("所选位置已有记录时不重复创建；换位置/自定义目录变化时补建", () => {
    const mine = tool("a", [
      shortcut("C:\\Desktop\\old.lnk", "desktop"),
      shortcut("D:\\Links\\old.lnk", "custom"),
    ])
    const sameDesktop = planShortcutRebuild({
      records: mine.shortcuts,
      fileName: "old",
      toolId: "a",
      tools: [mine],
      location: "desktop",
    })
    expect(sameDesktop.createAtLocation).toBe(false)

    const programs = planShortcutRebuild({
      records: mine.shortcuts,
      fileName: "old",
      toolId: "a",
      tools: [mine],
      location: "programs",
    })
    expect(programs.createAtLocation).toBe(true)

    const sameCustom = planShortcutRebuild({
      records: mine.shortcuts,
      fileName: "old",
      toolId: "a",
      tools: [mine],
      location: "custom",
      customDir: "d:/links",
    })
    expect(sameCustom.createAtLocation).toBe(false)

    const newCustom = planShortcutRebuild({
      records: mine.shortcuts,
      fileName: "old",
      toolId: "a",
      tools: [mine],
      location: "custom",
      customDir: "D:\\Other",
    })
    expect(newCustom.createAtLocation).toBe(true)
  })
})
