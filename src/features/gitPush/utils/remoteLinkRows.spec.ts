// 仓库链接 + Git 远程合并行模型回归测试
//
// 锁住合并区块的三条底线：
//   A. 平台行必须同时携带「手填链接」与「实测远程」两个位置，缺哪个就留空位而不是整行消失；
//   B. 未被平台认领的远程（origin / 同平台第二条远程）不能被合并吞掉，必须逐条可见；
//   C. 行顺序按 PLATFORM_META，其余远程按检测顺序追加（UI 顺序稳定，不随对象键序漂移）。
import type { RemoteRowItem } from "../components/common/EditableRemoteList.vue"
import {
  describe,
  expect,
  it,
} from "vitest"
import { buildRemoteLinkRows, resolveRemoteRowPlatform } from "./remoteLinkRows"

/** 手填链接行（useRepoLinks.rows 的形状：key 为平台 key，name/icon 来自 PLATFORM_META） */
function linkRow(platform: "github" | "gitee" | "gitea" | "cnb", url: string): RemoteRowItem {
  const meta = {
    github: { name: "GitHub", icon: "mdi:github" },
    gitee: { name: "Gitee", icon: "mdi:git" },
    gitea: { name: "Gitea", icon: "mdi:tea" },
    cnb: { name: "CNB", icon: "mdi:cloud-braces" },
  }[platform]
  return { key: platform, url, ...meta }
}

/** 实测远程行：识别为平台时 name/icon 用平台 label/icon，否则保留远程名 */
function remoteRow(
  key: string,
  url: string,
  platform?: "github" | "gitee" | "gitea" | "cnb",
): RemoteRowItem {
  if (!platform) {
    return { key, url, name: key }
  }
  const meta = {
    github: { name: "GitHub", icon: "mdi:github" },
    gitee: { name: "Gitee", icon: "mdi:git" },
    gitea: { name: "Gitea", icon: "mdi:tea" },
    cnb: { name: "CNB", icon: "mdi:cloud-braces" },
  }[platform]
  return { key, url, ...meta }
}

describe("buildRemoteLinkRows", () => {
  it("两侧都为空时返回空数组，交给调用方渲染空态", () => {
    expect(buildRemoteLinkRows([], [])).toEqual([])
  })

  it("只有手填链接的平台也出行，远程位置留空", () => {
    const rows = buildRemoteLinkRows([linkRow("github", "https://github.com/a/b")], [])
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      key: "github",
      kind: "platform",
      platform: "github",
      name: "GitHub",
      link: { url: "https://github.com/a/b", name: "github" },
      remote: null,
    })
  })

  it("只有实测远程的平台也出行，链接位置留空", () => {
    const rows = buildRemoteLinkRows([], [remoteRow("gitee", "git@gitee.com:a/b.git", "gitee")])
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      key: "gitee",
      kind: "platform",
      link: null,
      remote: { url: "git@gitee.com:a/b.git", name: "gitee" },
    })
  })

  it("同一平台的两个位置配成同一行（远程名与平台 key 不同也能认领）", () => {
    const rows = buildRemoteLinkRows(
      [linkRow("github", "https://github.com/a/b")],
      [remoteRow("origin", "git@github.com:a/b.git", "github")],
    )
    expect(rows).toHaveLength(1)
    expect(rows[0].link?.url).toBe("https://github.com/a/b")
    expect(rows[0].remote).toEqual({ url: "git@github.com:a/b.git", name: "origin" })
  })

  it("未归属平台的远程追加为 extra 行，只保留远程位置", () => {
    const rows = buildRemoteLinkRows([], [remoteRow("origin", "git@example.com:a/b.git")])
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      key: "origin",
      kind: "extra",
      platform: "",
      name: "origin",
      link: null,
      remote: { url: "git@example.com:a/b.git", name: "origin" },
    })
  })

  it("同平台的第二条远程降级为 extra 行，不丢任何一条", () => {
    const rows = buildRemoteLinkRows(
      [],
      [
        remoteRow("github", "https://github.com/a/b", "github"),
        remoteRow("github-mirror", "https://github.com/a/b-mirror", "github"),
      ],
    )
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({ key: "github", kind: "platform", remote: { name: "github" } })
    expect(rows[1]).toMatchObject({
      key: "github-mirror",
      kind: "extra",
      name: "github-mirror",
      remote: { name: "github-mirror" },
    })
  })

  it("行顺序：平台行按 PLATFORM_META，extra 行按远程检测顺序追加", () => {
    const rows = buildRemoteLinkRows(
      [linkRow("cnb", "https://cnb.cool/a/b"), linkRow("github", "https://github.com/a/b")],
      [
        remoteRow("upstream", "git@example.com:up.git"),
        remoteRow("gitee", "git@gitee.com:a/b.git", "gitee"),
        remoteRow("origin", "git@example.com:a/b.git"),
      ],
    )
    expect(rows.map((r) => r.key)).toEqual(["github", "gitee", "cnb", "upstream", "origin"])
  })

  it("未识别的远程名恰好叫 GitHub（无平台 icon）不会被误判为平台行", () => {
    const rows = buildRemoteLinkRows([], [{ key: "GitHub", url: "git@example.com:a/b.git", name: "GitHub" }])
    expect(rows).toHaveLength(1)
    expect(rows[0].kind).toBe("extra")
  })
})

describe("resolveRemoteRowPlatform", () => {
  it("平台投影（label + icon 同时相等）才命中", () => {
    expect(resolveRemoteRowPlatform(remoteRow("origin", "x", "gitea"))?.key).toBe("gitea")
    expect(resolveRemoteRowPlatform({ key: "origin", url: "x", name: "origin" })).toBeUndefined()
    expect(resolveRemoteRowPlatform({ key: "GitHub", url: "x", name: "GitHub", icon: "mdi:github" })?.key).toBe("github")
  })
})
