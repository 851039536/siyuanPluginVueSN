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
import {
  buildRemoteLinkRows,
  isRemoteUrlMismatch,
  planRemoteConfig,
  planRowRemoteWrite,
  resolveRemoteRowPlatform,
  sameRemoteUrl,
} from "./remoteLinkRows"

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

describe("sameRemoteUrl", () => {
  it("忽略末尾斜杠、.git 后缀与大小写差异", () => {
    expect(sameRemoteUrl("https://github.com/a/b", "https://github.com/a/b/")).toBe(true)
    expect(sameRemoteUrl("https://github.com/a/b.git", "https://github.com/a/b")).toBe(true)
    expect(sameRemoteUrl("https://GitHub.com/A/B", "https://github.com/a/b")).toBe(true)
  })

  it("空地址不算相同（避免把「没配」误判成「已配」）", () => {
    expect(sameRemoteUrl("", "")).toBe(false)
    expect(sameRemoteUrl("https://github.com/a/b", "")).toBe(false)
  })

  it("不同仓库不相同", () => {
    expect(sameRemoteUrl("https://github.com/a/b", "https://github.com/a/c")).toBe(false)
  })
})

describe("planRemoteConfig", () => {
  it("没有远程时用平台 key 新建", () => {
    expect(planRemoteConfig([], "github", "https://github.com/a/b")).toEqual({ action: "add", name: "github" })
  })

  it("已有远程指向同一地址时复用，不重复建一条", () => {
    const plan = planRemoteConfig(
      [remoteRow("origin", "https://github.com/a/b.git", "github")],
      "github",
      "https://github.com/a/b",
    )
    expect(plan).toEqual({ action: "reuse", name: "origin" })
  })

  it("平台名已被占用但指向别的地址时判冲突，绝不覆盖", () => {
    const plan = planRemoteConfig(
      [remoteRow("github", "https://github.com/other/repo", "github")],
      "github",
      "https://github.com/a/b",
    )
    expect(plan).toEqual({ action: "conflict", name: "github" })
  })

  it("同名远程指向同一地址时按复用处理（不覆盖也不新建）", () => {
    const plan = planRemoteConfig(
      [remoteRow("github", "https://github.com/a/b", "github")],
      "github",
      "https://github.com/a/b",
    )
    expect(plan).toEqual({ action: "reuse", name: "github" })
  })
})

describe("isRemoteUrlMismatch", () => {
  it("两侧都有值且指向不同仓库才算不一致", () => {
    expect(isRemoteUrlMismatch("https://github.com/a/b", "https://github.com/a/c")).toBe(true)
    expect(isRemoteUrlMismatch("https://github.com/a/b", "https://github.com/a/b.git")).toBe(false)
    expect(isRemoteUrlMismatch("", "https://github.com/a/b")).toBe(false)
    expect(isRemoteUrlMismatch("https://github.com/a/b", "")).toBe(false)
  })
})

describe("planRowRemoteWrite", () => {
  // 回归背景：合并成「一行一个地址」后，编辑按钮只写手填链接，
  // 已配对的远程（常见是 cnb 行里名为 origin/cnb 的那条）永远改不动 ⇒ 用户报「远程配置不了」。
  it("本行已配对远程且地址变了 ⇒ 直接改写它（不是新建、也不是判冲突）", () => {
    const plan = planRowRemoteWrite(
      { name: "cnb", url: "https://cnb.cool/a/old.git" },
      [remoteRow("cnb", "https://cnb.cool/a/old.git", "cnb")],
      "cnb",
      "https://cnb.cool/a/new.git",
    )
    expect(plan).toEqual({ action: "update", name: "cnb" })
  })

  it("本行已配对远程但地址相同 ⇒ 什么都不写", () => {
    const plan = planRowRemoteWrite(
      { name: "origin", url: "https://cnb.cool/a/b.git" },
      [remoteRow("origin", "https://cnb.cool/a/b.git", "cnb")],
      "cnb",
      "https://cnb.cool/a/b/",
    )
    expect(plan).toEqual({ action: "none" })
  })

  it("本行无远程 ⇒ 回落到新增决策（同地址复用、同名冲突、否则按平台名新建）", () => {
    expect(planRowRemoteWrite(null, [], "cnb", "https://cnb.cool/a/b")).toEqual({ action: "add", name: "cnb" })
    expect(planRowRemoteWrite(
      null,
      [remoteRow("origin", "https://cnb.cool/a/b.git", "cnb")],
      "cnb",
      "https://cnb.cool/a/b",
    )).toEqual({ action: "none" })
    expect(planRowRemoteWrite(
      null,
      [remoteRow("cnb", "https://cnb.cool/a/other.git", "cnb")],
      "cnb",
      "https://cnb.cool/a/b.git",
    )).toEqual({ action: "conflict", name: "cnb" })
  })

  it("没有平台 key（extra 行）⇒ 不写", () => {
    expect(planRowRemoteWrite(null, [], "", "https://cnb.cool/a/b")).toEqual({ action: "none" })
  })
})
