import { describe, expect, it } from "vitest"
import { highlightCode, parseMarkdown, sanitizeHtml } from "./mdRenderer"

/**
 * 语言子集回归：mdRenderer 用 `highlight.js/lib/common`（36 种常用语言），
 * 这里锁住「常用语言仍能高亮」与「未知语言回退为转义文本」两条边界。
 * 变更是为了把整包 193 种语言从产物里拿掉，不是改渲染行为。
 */
const HIGHLIGHT_SAMPLES: Record<string, string> = {
  typescript: "const value: number = 1",
  javascript: "const value = 1",
  json: '{"value": 1}',
  bash: "echo hello",
  shell: "$ echo hello",
  python: "def main():\n  pass",
  java: "class Main {}",
  go: "func main() {}",
  rust: "fn main() {}",
  sql: "SELECT * FROM t",
  yaml: "value: 1",
  xml: "<tag>text</tag>",
  css: "a { color: red; }",
  scss: "$color: red;\na { color: $color; }",
  diff: "+added\n-removed",
  markdown: "# title",
  kotlin: "fun main() {}",
  swift: "func main() {}",
  csharp: "class Main {}",
  cpp: "int main() { return 0; }",
  php: "<?php echo 1;",
  ruby: "def main\nend",
}

describe("mdRenderer highlight language subset", () => {
  for (const [language, sample] of Object.entries(HIGHLIGHT_SAMPLES)) {
    it(`highlights ${language}`, () => {
      const html = highlightCode(sample, language)
      expect(html).toContain("hljs-")
    })
  }

  it("keeps common aliases working", () => {
    expect(highlightCode("const value = 1", "ts")).toContain("hljs-")
    expect(highlightCode("const value = 1", "tsx")).toContain("hljs-")
    expect(highlightCode("const value = 1", "js")).toContain("hljs-")
    expect(highlightCode("echo hi", "sh")).toContain("hljs-")
    expect(highlightCode("value: 1", "yml")).toContain("hljs-")
    expect(highlightCode("<tag />", "html")).toContain("hljs-")
  })

  it("falls back to escaped text for an unknown language", () => {
    const html = highlightCode("<script>alert(1)</script>", "not-a-real-language")
    expect(html).not.toContain("<script>")
    expect(html).not.toContain("hljs-")
    expect(html).toContain("&lt;script&gt;")
  })

  it("highlights fenced code in markdown", () => {
    const html = parseMarkdown("```ts\nconst value: number = 1\n```", { codeHighlight: true })
    expect(html).toContain('class="language-ts"')
    expect(html).toContain("hljs-")
  })

  it("converts hljs classes to inline styles for the wechat preset", () => {
    const html = parseMarkdown("```ts\nconst value: number = 1\n```", "wechat")
    expect(html).toContain("style=\"")
    expect(html).not.toContain('class="hljs-')
  })
})

describe("mdRenderer sanitization still holds", () => {
  it("strips script tags from AI-generated markdown", () => {
    const out = parseMarkdown("hello <script>alert(1)</script> world")
    expect(out).not.toContain("<script")
  })

  it("strips onerror handlers on img", () => {
    const out = parseMarkdown('<img src=x onerror="alert(1)">')
    expect(out).not.toContain("onerror")
  })

  it("strips javascript: hrefs", () => {
    const out = sanitizeHtml('<a href="javascript:alert(1)">x</a>')
    expect(out).not.toContain("javascript:")
  })

  it("keeps ordinary markdown rendering", () => {
    const out = parseMarkdown("# Title\n\n**bold** text")
    expect(out).toContain("<h1")
    expect(out).toContain("<strong>")
  })

  it("keeps external links", () => {
    const out = parseMarkdown("[a](https://example.com)")
    expect(out).toContain("https://example.com")
  })
})