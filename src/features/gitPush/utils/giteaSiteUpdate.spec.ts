// Gitea 换址 URL 规则：仓库链接与 git remote 的路径/协议/凭据/子路径处理
import { describe, expect, it } from "vitest"
import { rewriteGiteaSiteLink, rewriteGiteaSiteRemoteUrl } from "./giteaSiteUpdate"

const OLD = "http://kaigitea.s.3q.hair/"
const NEW = "https://git.kai.example/gitea/"

describe("rewriteGiteaSiteLink —— 项目里的 Gitea 浏览器链接", () => {
  it("保留仓库路径与 .git 后缀，切换到新站点（含子路径）", () => {
    expect(rewriteGiteaSiteLink("http://kaigitea.s.3q.hair/kai/GitDesk.git", OLD, NEW))
      .toBe("https://git.kai.example/gitea/kai/GitDesk.git")
    expect(rewriteGiteaSiteLink("http://kaigitea.s.3q.hair/kai/GitDesk", OLD, "https://git.kai.example/"))
      .toBe("https://git.kai.example/kai/GitDesk")
  })

  it("旧站点带子路径时只迁移其下的仓库路径，不把旧前缀带到新站点", () => {
    const oldSite = "https://old.example/gitold/"
    const newSite = "https://new.example/gitnew/"
    expect(rewriteGiteaSiteLink("https://old.example/gitold/kai/GitDesk.git", oldSite, newSite))
      .toBe("https://new.example/gitnew/kai/GitDesk.git")
    // 同主机但不在旧站点根路径下的链接不猜测
    expect(rewriteGiteaSiteLink("https://old.example/other/kai/GitDesk.git", oldSite, newSite)).toBeNull()
  })

  it("其他主机、非 http(s)、带查询/锚点或新旧站点相同都不改写", () => {
    expect(rewriteGiteaSiteLink("https://github.com/kai/GitDesk", OLD, NEW)).toBeNull()
    expect(rewriteGiteaSiteLink("git@kaigitea.s.3q.hair:kai/GitDesk.git", OLD, NEW)).toBeNull()
    expect(rewriteGiteaSiteLink("javascript:alert(1)", OLD, NEW)).toBeNull()
    expect(rewriteGiteaSiteLink("http://kaigitea.s.3q.hair/kai/GitDesk.git?tab=1", OLD, NEW)).toBeNull()
    expect(rewriteGiteaSiteLink("http://kaigitea.s.3q.hair/kai/GitDesk.git#readme", OLD, NEW)).toBeNull()
    expect(rewriteGiteaSiteLink("http://kaigitea.s.3q.hair/kai/GitDesk.git", OLD, OLD)).toBeNull()
  })
})

describe("rewriteGiteaSiteRemoteUrl —— 项目关联的 git remote", () => {
  it("https 远程按新旧站点子路径迁移，并保留令牌等账号信息", () => {
    expect(rewriteGiteaSiteRemoteUrl("http://kaigitea.s.3q.hair/kai/GitDesk.git", OLD, NEW))
      .toBe("https://git.kai.example/gitea/kai/GitDesk.git")
    expect(rewriteGiteaSiteRemoteUrl("https://user:token@kaigitea.s.3q.hair/kai/GitDesk.git", OLD, NEW))
      .toBe("https://user:token@git.kai.example/gitea/kai/GitDesk.git")
  })

  it("旧站点带子路径时剥离旧前缀；路径不在旧根下不改写", () => {
    const oldSite = "https://old.example/gitold/"
    const newSite = "https://new.example/gitnew/"
    expect(rewriteGiteaSiteRemoteUrl("https://old.example/gitold/kai/GitDesk.git", oldSite, newSite))
      .toBe("https://new.example/gitnew/kai/GitDesk.git")
    expect(rewriteGiteaSiteRemoteUrl("https://old.example/other/kai/GitDesk.git", oldSite, newSite)).toBeNull()
  })

  it("scp 短形式与 ssh:// 只换主机，保留用户、端口与 SSH 路径", () => {
    expect(rewriteGiteaSiteRemoteUrl("git@kaigitea.s.3q.hair:kai/GitDesk.git", OLD, NEW))
      .toBe("git@git.kai.example:kai/GitDesk.git")
    // ssh 路径不跟随 Web 子路径（自建 Gitea 的 SSH 克隆地址通常不带 ROOT_URL 子路径）
    expect(rewriteGiteaSiteRemoteUrl("git@kaigitea.s.3q.hair:kai/GitDesk.git", OLD, NEW))
      .not.toContain("/gitea/")
    expect(rewriteGiteaSiteRemoteUrl("ssh://git@kaigitea.s.3q.hair:2222/kai/GitDesk.git", OLD, NEW))
      .toBe("ssh://git@git.kai.example:2222/kai/GitDesk.git")
  })

  it("其他主机、不支持的协议、查询/锚点或本地路径都不改写", () => {
    expect(rewriteGiteaSiteRemoteUrl("https://github.com/kai/GitDesk.git", OLD, NEW)).toBeNull()
    expect(rewriteGiteaSiteRemoteUrl("git@gitee.com:kai/GitDesk.git", OLD, NEW)).toBeNull()
    expect(rewriteGiteaSiteRemoteUrl("file:///E:/repos/GitDesk", OLD, NEW)).toBeNull()
    expect(rewriteGiteaSiteRemoteUrl("E:/repos/GitDesk", OLD, NEW)).toBeNull()
    expect(rewriteGiteaSiteRemoteUrl("https://kaigitea.s.3q.hair/kai/GitDesk.git?x=1", OLD, NEW)).toBeNull()
    expect(rewriteGiteaSiteRemoteUrl("https://kaigitea.s.3q.hair/kai/GitDesk.git", OLD, OLD)).toBeNull()
  })
})
