import {
  describe,
  expect,
  it,
} from "vitest"
import { htmlToText, isSafeFetchUrl } from "./webFetch"

describe("isSafeFetchUrl", () => {
  it("允许普通公网 http/https 地址", () => {
    expect(isSafeFetchUrl("https://example.com/a?b=1").ok).toBe(true)
    expect(isSafeFetchUrl("http://news.example.org").ok).toBe(true)
  })

  it("拒绝非 http/https 与带凭据的地址", () => {
    expect(isSafeFetchUrl("file:///etc/passwd").ok).toBe(false)
    expect(isSafeFetchUrl("ftp://example.com").ok).toBe(false)
    expect(isSafeFetchUrl("https://user:pass@example.com").ok).toBe(false)
    expect(isSafeFetchUrl("").ok).toBe(false)
  })

  it("拒绝本机、内网与单标签主机", () => {
    const blocked = [
      "http://localhost:6806/api/system/version",
      "http://127.0.0.1:6806/",
      "http://10.0.0.8/",
      "http://172.16.2.3/",
      "http://192.168.1.10/",
      "http://169.254.169.254/latest/meta-data",
      "http://[::1]:6806/",
      "http://intranet/",
      "http://router.local/",
    ]
    for (const url of blocked) {
      expect(isSafeFetchUrl(url).ok, url).toBe(false)
    }
  })
})

describe("htmlToText", () => {
  it("去掉脚本/样式并保留段落换行", () => {
    const html = "<h1>标题</h1><script>alert(1)</script><p>第一段</p><p>第二&nbsp;段</p>"
    const text = htmlToText(html)
    expect(text).toBe("标题\n第一段\n第二 段")
    expect(text).not.toContain("alert")
  })

  it("解码常见实体并压缩空白", () => {
    const html = "<div>a &amp; b</div><div>  c   d  </div><br>e"
    // div 结束与 br 叠加会保留一个空行（段落分隔），不强行合并
    expect(htmlToText(html)).toBe("a & b\nc d\n\ne")
  })

  it("空输入返回空串", () => {
    expect(htmlToText("")).toBe("")
  })
})
