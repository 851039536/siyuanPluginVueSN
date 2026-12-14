// src/features/passwordVault/utils/parser.spec.ts
//
// 覆盖「存密码」快捷入口的文本解析：分隔符优先级、字段映射、边界输入。
import { describe, expect, it } from "vitest"
import { parsePasswordText } from "./parser"

describe("parsePasswordText", () => {
  it("空串 / 纯空白 → 全空字段", () => {
    const empty = {
      name: "",
      account: "",
      password: "",
      description: "",
    }
    expect(parsePasswordText("")).toEqual(empty)
    expect(parsePasswordText("   \n\t ")).toEqual(empty)
  })

  it("单字段 → 作为名称", () => {
    expect(parsePasswordText("GitHub")).toEqual({
      name: "GitHub",
      account: "",
      password: "",
      description: "",
    })
  })

  it("2 字段 → 名称与账号同为首段，密码为次段", () => {
    expect(parsePasswordText("me@example.com secret")).toEqual({
      name: "me@example.com",
      account: "me@example.com",
      password: "secret",
      description: "",
    })
  })

  it("3 字段（中文冒号）→ 名称 / 账号 / 密码", () => {
    expect(parsePasswordText("GitHub：me@example.com：s3cret")).toEqual({
      name: "GitHub",
      account: "me@example.com",
      password: "s3cret",
      description: "",
    })
  })

  it("4+ 字段 → 第四项起合并为描述", () => {
    expect(parsePasswordText("GitHub:me@example.com:s3cret:工作:备用")).toEqual({
      name: "GitHub",
      account: "me@example.com",
      password: "s3cret",
      description: "工作 备用",
    })
  })

  it("支持下划线 / 短横线 / 竖线 / 逗号 / Tab", () => {
    for (const delimiter of ["_", "-", "|", ",", "\t"]) {
      expect(parsePasswordText(`名称${delimiter}账号${delimiter}密码`)).toMatchObject({
        name: "名称",
        account: "账号",
        password: "密码",
      })
    }
  })

  it("字段首尾空白被裁剪，空段被丢弃", () => {
    expect(parsePasswordText("  GitHub :  me@example.com  :  s3cret  ")).toEqual({
      name: "GitHub",
      account: "me@example.com",
      password: "s3cret",
      description: "",
    })
  })

  it("单个分隔符不会产生空字段条目", () => {
    // 只有冒号、没有内容 → 拆不出 2 段，回退为整串当作名称
    expect(parsePasswordText("：").name).toBe("：")
  })
})
