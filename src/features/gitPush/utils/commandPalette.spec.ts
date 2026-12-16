import { describe, expect, it } from "vitest"
import { filterCommands, moveSelection, type PaletteCommand } from "./commandPalette"

const noop = () => {}

function command(partial: Partial<PaletteCommand> & { id: string, title: string }): PaletteCommand {
  return {
    group: "action",
    groupLabel: "操作",
    run: noop,
    ...partial,
  }
}

const COMMANDS: PaletteCommand[] = [
  command({ id: "open-settings", title: "Open Settings", group: "config", groupLabel: "配置" }),
  command({ id: "save-settings", title: "Save Settings" }),
  command({ id: "push", title: "Git Push", keywords: ["upload", "远端"] }),
  command({ id: "pull", title: "Git Pull" }),
  command({ id: "add-project", title: "添加项目", keywords: ["create", "new"] }),
  command({ id: "views", title: "切换到列表视图", group: "view", groupLabel: "视图" }),
]

function ids(list: PaletteCommand[]): string[] {
  return list.map(item => item.id)
}

describe("filterCommands", () => {
  it("空查询与纯空白查询保持原顺序", () => {
    expect(ids(filterCommands(COMMANDS, ""))).toEqual(ids(COMMANDS))
    expect(ids(filterCommands(COMMANDS, "   "))).toEqual(ids(COMMANDS))
  })

  it("大小写不敏感，且能命中不连续子序列", () => {
    expect(ids(filterCommands(COMMANDS, "gIt"))).toEqual(["push", "pull"])
    expect(ids(filterCommands(COMMANDS, "opst"))).toContain("open-settings")
  })

  it("多个词必须同时命中（AND），且词序不影响命中", () => {
    expect(ids(filterCommands(COMMANDS, "git push"))).toEqual(["push"])
    expect(ids(filterCommands(COMMANDS, "push git"))).toEqual(["push"])
    expect(ids(filterCommands(COMMANDS, "git pull"))).toEqual(["pull"])
  })

  it("关键词与分组标题也参与匹配", () => {
    expect(ids(filterCommands(COMMANDS, "upload"))).toEqual(["push"])
    expect(ids(filterCommands(COMMANDS, "配置"))).toEqual(["open-settings"])
    expect(ids(filterCommands(COMMANDS, "视图"))).toEqual(["views"])
  })

  it("标题匹配排在关键词匹配之前", () => {
    const list: PaletteCommand[] = [
      command({ id: "keyword-only", title: "打开设置", keywords: ["settings"] }),
      command({ id: "title-match", title: "Settings" }),
    ]
    expect(ids(filterCommands(list, "settings"))).toEqual(["title-match", "keyword-only"])
  })

  it("连续前缀优先于中间子串与模糊子序列", () => {
    const list: PaletteCommand[] = [
      command({ id: "fuzzy", title: "Send test" }),
      command({ id: "middle", title: "Nested Settings" }),
      command({ id: "prefix", title: "Settings" }),
    ]
    expect(ids(filterCommands(list, "set"))).toEqual(["prefix", "middle", "fuzzy"])
  })

  it("同分保持原顺序", () => {
    const list: PaletteCommand[] = [
      command({ id: "a", title: "同步项目" }),
      command({ id: "b", title: "同步项目" }),
    ]
    expect(ids(filterCommands(list, "同步"))).toEqual(["a", "b"])
  })

  it("无匹配返回空数组", () => {
    expect(filterCommands(COMMANDS, "不存在的命令")).toEqual([])
  })
})

describe("moveSelection", () => {
  it("空列表返回 -1", () => {
    expect(moveSelection(0, 1, 0)).toBe(-1)
  })

  it("上下循环", () => {
    expect(moveSelection(0, 1, 3)).toBe(1)
    expect(moveSelection(2, 1, 3)).toBe(0)
    expect(moveSelection(0, -1, 3)).toBe(2)
  })

  it("尚无选中时向下落到首项、向上落到末项", () => {
    expect(moveSelection(-1, 1, 3)).toBe(0)
    expect(moveSelection(-1, -1, 3)).toBe(2)
  })
})
