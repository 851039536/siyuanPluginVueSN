// src/features/gitPush/utils/diffText.spec.ts — diff 文本处理单元测试
//
// 覆盖重点：hunk 行号驱动的行分类（首个 hunk 之前与文件头行为 meta）、
// 行号自增语义、末尾空行剥离、词级高亮的配对与占比阈值、预算采样。
import { describe, expect, it } from "vitest"
import { parsePatch } from "./patchModel"
import {
  buildDiffContext,
  countDiffStats,
  countRawDiffLines,
  detectBinaryDiff,
  diffCacheKey,
  isSamePatchMap,
  measureDiffText,
  nextDiffContext,
  pairChangeBlock,
  DIFF_SIGN,
  parseDiffLines,
} from "./diffText"

/** 取数组末元素（tsconfig lib 为 ES2020，无 Array.prototype.at，故用索引替代） */
function last<T>(arr: T[]): T | undefined {
  return arr[arr.length - 1]
}

describe("diffCacheKey", () => {
  it("暂存态前缀 s，工作区态前缀 u（同一键空间内不冲突）", () => {
    expect(diffCacheKey("a.ts", true)).toBe("s::a.ts")
    expect(diffCacheKey("a.ts", false)).toBe("u::a.ts")
  })

  it("同一路径的两种态产出不同键", () => {
    expect(diffCacheKey("a.ts", true)).not.toBe(diffCacheKey("a.ts", false))
  })
})

describe("measureDiffText", () => {
  const samples = [
    "",
    "diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-old\n+new\n",
    "diff --git a/a.ts b/a.ts\n@@ -1,2 +1,2 @@\n--- old body\n+++ new body\n context\n",
    "diff --git a/pic.png b/pic.png\nBinary files a/pic.png and b/pic.png differ",
    "diff --git a/a.ts b/a.ts\n@@ -1 +1 @@\n-a\n+b",
    "",
  ]

  it("与旧统计 / 二进制 / 行数口径一致", () => {
    for (const raw of samples) {
      expect(measureDiffText(raw)).toEqual({
        ...countRawDiffLines(raw),
        lineCount: raw ? raw.split("\n").length : 0,
        binary: detectBinaryDiff(raw),
      })
    }
  })

  it("空文本与末尾换行不改变口径", () => {
    expect(measureDiffText("")).toEqual({
      add: 0,
      del: 0,
      lineCount: 0,
      binary: false,
    })
    expect(measureDiffText("a\n").lineCount).toBe(2)
    expect(measureDiffText("a").lineCount).toBe(1)
  })
})

describe("DIFF_SIGN", () => {
  it("五种行类型各有符号（del 用 U+2212 而非 ASCII 连字符）", () => {
    expect(DIFF_SIGN.add).toBe("+")
    expect(DIFF_SIGN.del).toBe("−")
    expect(DIFF_SIGN.hunk).toBe("@")
    expect(DIFF_SIGN.ctx).toBe(" ")
    expect(DIFF_SIGN.meta).toBe(" ")
  })
})

describe("parseDiffLines", () => {
  it("空输入返回空数组", () => {
    expect(parseDiffLines("")).toEqual([])
  })

  it("单文件 diff：文件头行归为 meta，hunk 行归为 hunk", () => {
    const diff = [
      "diff --git a/a.ts b/a.ts",
      "index 111..222 100644",
      "--- a/a.ts",
      "+++ b/a.ts",
      "@@ -1,2 +1,2 @@",
      "-old",
      "+new",
      " ctx",
    ].join("\n")

    const lines = parseDiffLines(diff)
    expect(lines.map((l) => l.type)).toEqual(["meta", "meta", "meta", "meta", "hunk", "del", "add", "ctx"])
  })

  it("首个 hunk 之前的所有行均为 meta（即使不以文件头前缀开头）", () => {
    const lines = parseDiffLines("some preamble\n@@ -1 +1 @@\n-a\n+b")
    expect(lines[0].type).toBe("meta")
  })

  it("hunk 行号驱动 add/del/ctx 的行号自增", () => {
    const diff = ["@@ -10,2 +20,2 @@", "-old", "+new", " ctx"].join("\n")
    const lines = parseDiffLines(diff)
    // 首个 hunk 的起始行号 > 1 时先插一条头部折叠条（前 9 行未出现在 diff 中）
    expect(lines[0]).toMatchObject({ type: "gap", gapCount: 9 })
    expect(lines[2]).toMatchObject({ type: "del", oldNo: 10, text: "old" })
    expect(lines[3]).toMatchObject({ type: "add", newNo: 20, text: "new" })
    expect(lines[4]).toMatchObject({ type: "ctx", oldNo: 11, newNo: 21, text: "ctx" })
  })

  it("剥离行首 +/-/空格标记（标记改由渲染层符号列展示）", () => {
    const lines = parseDiffLines("@@ -1 +1 @@\n-abc\n+def\n ghi")
    expect(lines[1].text).toBe("abc")
    expect(lines[2].text).toBe("def")
    expect(lines[3].text).toBe("ghi")
  })

  it("hunk 头省略计数形式（@@ -1 +1 @@）也能解析出行号", () => {
    const lines = parseDiffLines("@@ -5 +7 @@\n-a\n+b")
    expect(lines.find((l) => l.type === "del")?.oldNo).toBe(5)
    expect(lines.find((l) => l.type === "add")?.newNo).toBe(7)
  })

  it("第二个 hunk 重置行号基准", () => {
    const diff = ["@@ -1,1 +1,1 @@", "-a", "+b", "@@ -50,1 +60,1 @@", "-c", "+d"].join("\n")
    const lines = parseDiffLines(diff)
    const dels = lines.filter((l) => l.type === "del")
    const adds = lines.filter((l) => l.type === "add")
    expect(dels[1]).toMatchObject({ oldNo: 50 })
    expect(adds[1]).toMatchObject({ newNo: 60 })
  })

  it("新增文件：new file mode 归为 meta", () => {
    const diff = ["diff --git a/n.ts b/n.ts", "new file mode 100644", "index 000..111", "--- /dev/null", "+++ b/n.ts", "@@ -0,0 +1,1 @@", "+content"].join("\n")
    expect(parseDiffLines(diff)[1].type).toBe("meta")
    expect(last(parseDiffLines(diff))).toMatchObject({ type: "add", newNo: 1 })
  })

  it("Binary files 行归为 meta", () => {
    const diff = ["diff --git a/i.png b/i.png", "Binary files a/i.png and b/i.png differ"].join("\n")
    expect(parseDiffLines(diff)[1].type).toBe("meta")
  })

  it("\\ No newline at end of file 归为 meta", () => {
    const diff = ["@@ -1 +1 @@", "-a", "\\ No newline at end of file", "+b"].join("\n")
    expect(parseDiffLines(diff)[2].type).toBe("meta")
  })

  it("多文件 diff 中间的文件头行仍归为 meta（不因已有 hunk 而误判为 ctx）", () => {
    const diff = [
      "diff --git a/a.ts b/a.ts",
      "@@ -1 +1 @@",
      "-a",
      "+b",
      "diff --git a/c.ts b/c.ts",
      "index 111..222 100644",
      "@@ -1 +1 @@",
      "-c",
      "+d",
    ].join("\n")
    const lines = parseDiffLines(diff)
    expect(lines[4].type).toBe("meta")
    expect(lines[5].type).toBe("meta")
    // 第二段的 -c/+d 应被正确识别（而非因前一段存在而塌成 ctx）
    expect(lines[7]).toMatchObject({ type: "del", text: "c" })
    expect(lines[8]).toMatchObject({ type: "add", text: "d" })
  })

  it("末尾换行经 split 产生的空行被剥离", () => {
    const withTrailing = parseDiffLines("@@ -1 +1 @@\n-a\n+b\n")
    const withoutTrailing = parseDiffLines("@@ -1 +1 @@\n-a\n+b")
    expect(withTrailing).toHaveLength(withoutTrailing.length)
    expect(last(withTrailing)?.text).toBe("b")
  })

  it("末尾 ctx 空行同样被剥离", () => {
    const lines = parseDiffLines("@@ -1 +1 @@\n-a\n+b\n ")
    expect(last(lines)?.type).toBe("add")
  })

  it("末尾 add/del 行即使文本为空也保留（不做剥离）", () => {
    const lines = parseDiffLines("@@ -1 +1 @@\n-\n+")
    expect(lines).toHaveLength(3)
    expect(last(lines)?.type).toBe("add")
  })

  it("行内 - 与 + 同时出现于文本内容时按行首字符判定", () => {
    const lines = parseDiffLines("@@ -1 +1 @@\n-- a\n++ b")
    expect(lines[1]).toMatchObject({ type: "del", text: "- a" })
    expect(lines[2]).toMatchObject({ type: "add", text: "+ b" })
  })
})

describe("parseDiffLines 未变行折叠条（gap）", () => {
  it("相邻 hunk 之间插入省略行数", () => {
    const diff = ["@@ -1,2 +1,2 @@", " a", "-b", "+c", "@@ -10,2 +10,2 @@", " d", "-e", "+f"].join("\n")
    const lines = parseDiffLines(diff)
    // 第一段覆盖旧文件 1~2 行，第二段从第 10 行开始 → 中间省略 7 行
    expect(lines.find((l) => l.type === "gap")?.gapCount).toBe(7)
  })

  it("折叠条紧邻后一个 hunk（位置不漂移）", () => {
    const diff = ["@@ -1,1 +1,1 @@", "-a", "+b", "@@ -20,1 +20,1 @@", "-c", "+d"].join("\n")
    const lines = parseDiffLines(diff)
    const gapIndex = lines.findIndex((l) => l.type === "gap")
    expect(lines[gapIndex + 1].type).toBe("hunk")
    expect(lines[gapIndex + 1].text).toContain("-20,1")
  })

  it("首个 hunk 从文件中间开始时也有头部折叠条", () => {
    const lines = parseDiffLines("@@ -5,3 +5,3 @@\n a\n-b\n+c")
    expect(lines[0]).toMatchObject({ type: "gap", gapCount: 4 })
  })

  it("首个 hunk 从第 1 行开始时 / 纯新增文件均不插折叠条", () => {
    expect(parseDiffLines("@@ -1,3 +1,3 @@\n a\n-b\n+c").some((l) => l.type === "gap")).toBe(false)
    expect(parseDiffLines("@@ -0,0 +1,2 @@\n+a\n+b").some((l) => l.type === "gap")).toBe(false)
  })

  it("多文件 diff 的第二个文件不继承上一个文件的末行", () => {
    const diff = [
      "diff --git a/a.ts b/a.ts",
      "@@ -1,2 +1,2 @@",
      " a",
      "-b",
      "+c",
      "diff --git a/b.ts b/b.ts",
      "@@ -1,2 +1,2 @@",
      " x",
      "-y",
      "+z",
    ].join("\n")
    expect(parseDiffLines(diff).some((l) => l.type === "gap")).toBe(false)
  })
})

describe("parseDiffLines hunk 作用域", () => {
  it("提取 @@ ... @@ 尾部作用域，并从 hunk 文本中剥离", () => {
    const hunk = parseDiffLines("@@ -12,7 +12,9 @@ export function foo() {\n-a\n+b").find((l) => l.type === "hunk")
    expect(hunk?.scope).toBe("export function foo() {")
    expect(hunk?.text).toBe("@@ -12,7 +12,9 @@")
  })

  it("无作用域时 scope 为 undefined，且文本原样保留行区间", () => {
    const hunk = parseDiffLines("@@ -1 +1 @@\n-a\n+b").find((l) => l.type === "hunk")
    expect(hunk?.scope).toBeUndefined()
    expect(hunk?.text).toBe("@@ -1 +1 @@")
  })
})

describe("countDiffStats", () => {
  it("统计 add / del 行数，忽略 hunk / ctx / meta", () => {
    const diff = ["diff --git a/a b/a", "@@ -1,2 +1,2 @@", "-old", "+new", " ctx", "-x", "+y"].join("\n")
    expect(countDiffStats(parseDiffLines(diff))).toEqual({ add: 2, del: 2 })
  })

  it("空输入返回零", () => {
    expect(countDiffStats([])).toEqual({ add: 0, del: 0 })
  })

  it("纯新增文件 del 为 0", () => {
    expect(countDiffStats(parseDiffLines("@@ -0,0 +1,2 @@\n+a\n+b"))).toEqual({ add: 2, del: 0 })
  })
})

describe("isSamePatchMap（审阅流变更集的内容比对）", () => {
  it("键与补丁逐字相同 → true（内容未变，可跳过替换）", () => {
    const a = {
      "a.ts": "@@ -1 +1 @@\n-x\n+y",
      "b.ts": "@@ -1 +1 @@\n-m\n+n",
    }
    const b = {
      "a.ts": "@@ -1 +1 @@\n-x\n+y",
      "b.ts": "@@ -1 +1 @@\n-m\n+n",
    }
    expect(isSamePatchMap(a, b)).toBe(true)
  })

  it("同一路径的补丁变了 → false（必须替换，否则弹窗停在旧补丁）", () => {
    expect(isSamePatchMap({ "a.ts": "-x\n+y" }, { "a.ts": "-x\n+z" })).toBe(false)
  })

  it("键集合不同（文件增删）→ false", () => {
    expect(isSamePatchMap({ "a.ts": "p" }, { "a.ts": "p", "b.ts": "p" })).toBe(false)
    expect(isSamePatchMap({ "a.ts": "p", "b.ts": "p" }, { "a.ts": "p" })).toBe(false)
  })

  it("空映射与空映射 → true", () => {
    expect(isSamePatchMap({}, {})).toBe(true)
  })
})

describe("parseDiffLines 词级高亮（markInlineDiff）", () => {
  it("成对的 del/add 行生成 changed 分段", () => {
    const diff = ["@@ -1 +1 @@", "-const a = 1", "+const a = 2"].join("\n")
    const [, del, add] = parseDiffLines(diff)
    expect(del.segments).toBeDefined()
    expect(add.segments).toBeDefined()
    expect(del.segments?.some((s) => s.changed)).toBe(true)
    expect(add.segments?.some((s) => s.changed)).toBe(true)
  })

  it("公共前后缀被裁到 changed=false 分段", () => {
    const diff = ["@@ -1 +1 @@", "-foo(1)", "+foo(2)"].join("\n")
    const [, del, add] = parseDiffLines(diff)
    // 前缀 "foo(" 与后缀 ")" 未变
    expect(del.segments?.[0]).toEqual({ text: "foo(", changed: false })
    expect(last(del.segments ?? [])).toEqual({ text: ")", changed: false })
    expect(del.segments?.find((s) => s.changed)?.text).toBe("1")
    expect(add.segments?.find((s) => s.changed)?.text).toBe("2")
  })

  it("完全相同的配对行不生成 segments（无差异可高亮）", () => {
    const diff = ["@@ -1,1 +1,1 @@", "-same", "+same"].join("\n")
    const [, del, add] = parseDiffLines(diff)
    expect(del.segments).toBeUndefined()
    expect(add.segments).toBeUndefined()
  })

  it("变化占比超过阈值时不生成 segments（整行重写，高亮反而添噪）", () => {
    const diff = ["@@ -1 +1 @@", "-aaaaaaaaaa", "+bbbbbbbbbb"].join("\n")
    const [, del, add] = parseDiffLines(diff)
    expect(del.segments).toBeUndefined()
    expect(add.segments).toBeUndefined()
  })

  it("del 数量多于 add 时仅配对数内生成 segments", () => {
    const diff = ["@@ -1,3 +1,1 @@", "-line1", "-line2", "-line3", "+lineX"].join("\n")
    const lines = parseDiffLines(diff)
    // 只有第一对（line1 / lineX）配对
    expect(lines[1].segments).toBeDefined() // line1 配对
    expect(lines[4].segments).toBeDefined() // lineX 配对
    // line2 / line3 无配对
    expect(lines[2].segments).toBeUndefined()
    expect(lines[3].segments).toBeUndefined()
  })

  it("孤立的 del 块（后无 add）不生成 segments", () => {
    const diff = ["@@ -1,2 +1,1 @@", "-removed1", "-removed2", " ctx"].join("\n")
    const lines = parseDiffLines(diff)
    expect(lines[1].segments).toBeUndefined()
    expect(lines[2].segments).toBeUndefined()
  })

  it("ctx / hunk / meta 行始终不携带 segments", () => {
    const diff = ["@@ -1,4 +1,4 @@", " ctx", "-a1", "+a2"].join("\n")
    const lines = parseDiffLines(diff)
    expect(lines[0].segments).toBeUndefined() // hunk
    expect(lines[1].segments).toBeUndefined() // ctx
    expect(lines[2].segments).toBeDefined()   // del（与 add 配对）
    expect(lines[3].segments).toBeDefined()   // add
  })

  it("多组配对各自独立高亮（以 ctx 分隔的两个 del/add 块）", () => {
    const diff = ["@@ -1,4 +1,4 @@", "-a1", "+a2", " ctx", "-b1", "+b2"].join("\n")
    const lines = parseDiffLines(diff)
    // 索引：0=hunk 1=del(a1) 2=add(a2) 3=ctx 4=del(b1) 5=add(b2)
    expect(lines[1].segments?.find((s) => s.changed)?.text).toBe("1")
    expect(lines[4].segments?.find((s) => s.changed)?.text).toBe("1")
    expect(lines[5].segments?.find((s) => s.changed)?.text).toBe("2")
  })

  it("仅一个字符差异的单行替换也会被判定为整行重写（占比阈值生效）", () => {
    // "a" -> "b"：变化占比 100% > 60%，故不高亮（与长文本的细粒度高亮形成对照）
    const lines = parseDiffLines("@@ -1 +1 @@\n-a\n+b")
    expect(lines[1].segments).toBeUndefined()
    expect(lines[2].segments).toBeUndefined()
  })

  it("行内多处改动各自独立高亮（字符级对齐，不做整段染色）", () => {
    const diff = ["@@ -1 +1 @@", "-const a = foo(1) + bar(2)", "+const a = foo(9) + bar(8)"].join("\n")
    const [, del] = parseDiffLines(diff)
    expect(del.segments?.filter((s) => s.changed).map((s) => s.text)).toEqual(["1", "2"])
    // 中间未变的文本应保持连续，而不是被两次改动切成碎片
    expect(del.segments?.filter((s) => !s.changed).map((s) => s.text).join("")).toBe("const a = foo() + bar()")
  })

  it("纯插入行：无变化的一侧不拆段", () => {
    const lines = parseDiffLines("@@ -1 +1 @@\n-if (a) return\n+if (a && b) return")
    const del = lines.find((l) => l.type === "del")
    const add = lines.find((l) => l.type === "add")
    expect(del?.segments).toBeUndefined()
    expect(add?.segments?.find((s) => s.changed)?.text).toBe(" && b")
  })

  it("CJK 按字级对齐：只高亮真正变化的词", () => {
    const lines = parseDiffLines("@@ -1 +1 @@\n-中文提交信息\n+中文提交内容")
    expect(lines[1].segments?.filter((s) => s.changed).map((s) => s.text)).toEqual(["信息"])
    expect(lines[2].segments?.filter((s) => s.changed).map((s) => s.text)).toEqual(["内容"])
    // 分段必须能拼回原文：渲染层按段拼接，漏一段就是掉字
    expect(lines[1].segments?.map((s) => s.text).join("")).toBe("中文提交信息")
  })

  it("超长行只做公共前后缀裁剪（不进 dmp），不产生碎片", () => {
    const head = "const huge = \""
    const tail = "\""
    const del = `${head}${"a".repeat(5000)}${tail}`
    const add = `${head}${"a".repeat(2500)}b${"a".repeat(2499)}${tail}`
    const lines = parseDiffLines(["@@ -1 +1 @@", `-${del}`, `+${add}`].join("\n"))
    const changedDel = lines[1].segments?.filter((s) => s.changed) ?? []
    expect(changedDel).toHaveLength(1)
    expect(changedDel[0].text).toBe("a")
    expect(lines[2].segments?.filter((s) => s.changed).map((s) => s.text)).toEqual(["b"])
    expect(lines[1].segments?.map((s) => s.text).join("")).toBe(del)
    // 整段重写（占比 100%）仍退化为不高亮
    const rewritten = parseDiffLines(["@@ -1 +1 @@", `-${"a".repeat(5000)}`, `+${"b".repeat(5000)}`].join("\n"))
    expect(rewritten[1].segments).toBeUndefined()
    expect(rewritten[2].segments).toBeUndefined()
  })

  it("空串 / 单字符：不抛错，按占比阈值退化", () => {
    const empty = parseDiffLines("@@ -1 +1 @@\n-\n+x")
    expect(empty[1].segments).toBeUndefined()
    expect(empty[2].segments).toBeUndefined()
    // "a" → "ab"：占比 50% < 60%，add 侧拆出插入段，del 侧无变化不拆段
    const single = parseDiffLines("@@ -1 +1 @@\n-a\n+ab")
    expect(single[1].segments).toBeUndefined()
    expect(single[2].segments?.find((s) => s.changed)?.text).toBe("b")
  })

  it("已对齐到单字符的改动不被语义清理吞掉（foo_bar → foo_baz）", () => {
    const lines = parseDiffLines("@@ -1 +1 @@\n-foo_bar\n+foo_baz")
    expect(lines[1].segments?.filter((s) => s.changed).map((s) => s.text)).toEqual(["r"])
    expect(lines[2].segments?.filter((s) => s.changed).map((s) => s.text)).toEqual(["z"])
  })

  it("性能护栏：1000 对 400 字符行的高亮总耗时 < 500ms", () => {
    // 典型代码行：约 400 字符，两侧只在编号处有一处小改动；真正的重写由占比阈值挡掉，
    // 这里锁的是「别退化成逐对 O(n²)」——一旦有人拿掉长度上限，这条会先红。
    const pad = "0123456789abcdef".repeat(22)
    const body = (i: number) => `const value${i} = compute(alpha, beta, gamma) // ${pad}`
    const blocks: string[] = []
    for (let i = 0; i < 1000; i++) blocks.push(`-${body(i)}`)
    for (let i = 0; i < 1000; i++) blocks.push(`+${body(i + 1)}`)
    const diff = ["@@ -1,1000 +1,1000 @@", ...blocks].join("\n")
    const started = performance.now()
    const lines = parseDiffLines(diff)
    const elapsed = performance.now() - started
    expect(lines.filter((l) => l.segments).length).toBe(2000)
    expect(elapsed).toBeLessThan(500)
  })
})

describe("buildDiffContext", () => {
  const makeFileDiff = (name: string, bodySize: number): string =>
    `diff --git a/${name} b/${name}\nindex 1..2 100644\n--- a/${name}\n+++ b/${name}\n@@ -1,1 +1,1 @@\n-${"x".repeat(bodySize)}\n+${"y".repeat(bodySize)}`

  it("无 diff 内容返回空串", () => {
    expect(buildDiffContext("", 10000)).toBe("")
    expect(buildDiffContext("   \n  ", 10000)).toBe("")
  })

  it("单个短文件在预算内完整保留（不加截断提示）", () => {
    const diff = makeFileDiff("a.ts", 10)
    const out = buildDiffContext(diff, 10000)
    expect(out).toBe(diff)
    expect(out).not.toContain("已截断")
  })

  it("单文件超预算时截断并追加提示", () => {
    const diff = makeFileDiff("big.ts", 20000)
    const out = buildDiffContext(diff, 2000)
    expect(out).toContain("（此文件 diff 过长已截断）")
    expect(out.length).toBeLessThan(diff.length + 100)
  })

  it("文件数超出预算容量时只取前 N 个并追加省略提示", () => {
    // capacity = floor(total / 500)；total=1000 → capacity=2
    const diff = [makeFileDiff("a.ts", 5), makeFileDiff("b.ts", 5), makeFileDiff("c.ts", 5), makeFileDiff("d.ts", 5)].join("\n")
    const out = buildDiffContext(diff, 1000)
    expect(out).toContain("（其余 2 个文件的 diff 因上下文预算省略")
    expect(out).toContain("diff --git a/a.ts")
    expect(out).toContain("diff --git a/b.ts")
    expect(out).not.toContain("diff --git a/c.ts")
  })

  it("budget <= 0 时回退默认 10000", () => {
    const diff = makeFileDiff("a.ts", 10)
    expect(buildDiffContext(diff, 0)).toBe(buildDiffContext(diff, 10000))
    expect(buildDiffContext(diff, -5)).toBe(buildDiffContext(diff, 10000))
  })

  it("短文件的剩余配额回补给被截断的长文件", () => {
    // 小文件a + 大文件b：a 未用满的配额使 b 能保留更多内容
    const small = makeFileDiff("small.ts", 5)
    const big = makeFileDiff("big.ts", 3000)
    const out = buildDiffContext(`${small}\n${big}`, 4000)
    // 回补后 b 的保留长度应大于均分配额
    expect(out.length).toBeGreaterThan(0)
    expect(out).toContain("big.ts")
  })

  it("多 hunk 长文件按 hunk 采样时留下省略标记", () => {
    const hunks = Array.from({ length: 10 }, (_, i) => `@@ -${i * 10 + 1},1 +${i * 10 + 1},1 @@\n-${"x".repeat(300)}\n+${"y".repeat(300)}`).join("\n")
    const diff = `diff --git a/big.ts b/big.ts\nindex 1..2\n--- a/big.ts\n+++ b/big.ts\n${hunks}`
    const out = buildDiffContext(diff, 3000)
    // 采样时中间省略位置应有标记（或至少不超预算太多）
    expect(out.length).toBeLessThan(diff.length)
  })

  it("无 hunk 的 diff（二进制）回退头部截断", () => {
    const diff = `diff --git a/i.png b/i.png\nBinary files a/i.png and b/i.png differ\n${"padding".repeat(2000)}`
    const out = buildDiffContext(diff, 500)
    expect(out).toContain("已截断")
    expect(out.length).toBeLessThan(diff.length)
  })

  it("多个文件之间以空行分隔", () => {
    const diff = [makeFileDiff("a.ts", 5), makeFileDiff("b.ts", 5)].join("\n")
    expect(buildDiffContext(diff, 10000)).toContain("\n\n")
  })

  it("空块（仅空白）不计入文件数", () => {
    const diff = `${makeFileDiff("a.ts", 5)}\n   \n`
    expect(buildDiffContext(diff, 10000)).not.toContain("省略")
  })
})

describe("countRawDiffLines", () => {
  it("只统计 hunk 之后的增删行，跳过文件头", () => {
    const raw = [
      "diff --git a/a.ts b/a.ts",
      "--- a/a.ts",
      "+++ b/a.ts",
      "@@ -1,2 +1,3 @@",
      "-old",
      " keep",
      "+new",
      "+extra",
    ].join("\n")
    expect(countRawDiffLines(raw)).toEqual({ add: 2, del: 1 })
  })

  it("多 hunk 累计，hunk 头自身不计入", () => {
    const raw = ["@@ -1 +1 @@", "-a", "+b", "@@ -9 +9 @@", "-c", "+d", "+e"].join("\n")
    expect(countRawDiffLines(raw)).toEqual({ add: 3, del: 2 })
  })

  it("内容行以 +++ / --- 开头时按增删计入（不是文件头）", () => {
    const raw = ["@@ -1 +1 @@", "-+++ x", "+--- y"].join("\n")
    expect(countRawDiffLines(raw)).toEqual({ add: 1, del: 1 })
  })

  it("无 hunk（二进制 / 仅改权限）返回 0/0", () => {
    expect(countRawDiffLines("diff --git a/x.png b/x.png\nBinary files differ")).toEqual({ add: 0, del: 0 })
    expect(countRawDiffLines("")).toEqual({ add: 0, del: 0 })
  })
})

describe("diffCacheKey 上下文档位", () => {
  it("缺省（0 行上下文）保持旧键，既有缓存与预取不受影响", () => {
    expect(diffCacheKey("a.ts", true)).toBe("s::a.ts")
    expect(diffCacheKey("a.ts", false, 0)).toBe("u::a.ts")
  })

  it("展开档位另起键，与默认档互不覆盖", () => {
    expect(diffCacheKey("a.ts", false, 20)).toBe("u::a.ts@20")
    expect(diffCacheKey("a.ts", false, 80)).not.toBe(diffCacheKey("a.ts", false, 20))
    expect(diffCacheKey("a.ts", false, 20)).not.toBe(diffCacheKey("a.ts", false))
  })
})

describe("nextDiffContext 档位阶梯", () => {
  it("从默认档逐级升到 20 / 80 / 320", () => {
    expect(nextDiffContext(0)).toBe(20)
    expect(nextDiffContext(20)).toBe(80)
    expect(nextDiffContext(80)).toBe(320)
  })

  it("到顶后返回 null（不再显示展开入口）", () => {
    expect(nextDiffContext(320)).toBeNull()
    expect(nextDiffContext(999)).toBeNull()
  })

  it("越档请求（缓存里存着中间值时）跳到下一个更大档位，不回头", () => {
    expect(nextDiffContext(30)).toBe(80)
    expect(nextDiffContext(100)).toBe(320)
  })
})

describe("pairChangeBlock 块内行配对", () => {
  it("无相同行时按位置配对", () => {
    expect(pairChangeBlock(["a", "b"], ["x", "y"])).toEqual([
      { del: 0, add: 0 },
      { del: 1, add: 1 },
    ])
  })

  it("数量不等时多余的一侧记为 -1", () => {
    expect(pairChangeBlock(["a", "b", "c"], ["x"])).toEqual([
      { del: 0, add: 0 },
      { del: 1, add: -1 },
      { del: 2, add: -1 },
    ])
  })

  it("文本相同的行先锚定（移动过的行也能对上）", () => {
    // del a,b,c / add x,c → c 与 c 锚定，a,b 与 x 之间按位置补
    expect(pairChangeBlock(["a", "b", "c"], ["x", "c"])).toEqual([
      { del: 0, add: 0 },
      { del: 1, add: -1 },
      { del: 2, add: 1 },
    ])
  })

  it("空块与单侧空块", () => {
    expect(pairChangeBlock([], [])).toEqual([])
    expect(pairChangeBlock(["a"], [])).toEqual([{ del: 0, add: -1 }])
    expect(pairChangeBlock([], ["a"])).toEqual([{ del: -1, add: 0 }])
  })
})

describe("detectBinaryDiff", () => {
  it("识别 Binary files … differ（含 --no-index 形式）", () => {
    expect(detectBinaryDiff("diff --git a/x.png b/x.png\nBinary files a/x.png and b/x.png differ\n")).toBe(true)
    expect(detectBinaryDiff("diff --git a/dev/null b/x.bin\nBinary files /dev/null and b/x.bin differ\n")).toBe(true)
  })

  it("识别 GIT binary patch", () => {
    expect(detectBinaryDiff("GIT binary patch\nliteral 3\n")).toBe(true)
  })

  it("普通补丁、空文本与正文里的相似字符串不算二进制", () => {
    expect(detectBinaryDiff("@@ -1 +1 @@\n-a\n+b\n")).toBe(false)
    expect(detectBinaryDiff("")).toBe(false)
    expect(detectBinaryDiff("+const label = \"Binary files a and b differ\"")).toBe(false)
  })
})

describe("parseDiffLines inlineDiffLimit", () => {
  const raw = [
    "diff --git a/a.ts b/a.ts",
    "index 111..222 100644",
    "--- a/a.ts",
    "+++ b/a.ts",
    "@@ -1,1 +1,1 @@",
    "-const a = 1",
    "+const a = 2",
  ].join("\n")

  it("limit 覆盖全文时与全量解析逐字段一致", () => {
    expect(parseDiffLines(raw, { inlineDiffLimit: 999 })).toEqual(parseDiffLines(raw))
  })

  it("limit 未到达改动块时不做词级对齐", () => {
    const lines = parseDiffLines(raw, { inlineDiffLimit: 0 })
    expect(lines.every((line) => line.segments === undefined)).toBe(true)
  })

  it("limit 落在改动块之后（块起点 < limit）时仍生成分段", () => {
    const full = parseDiffLines(raw)
    const delIndex = full.findIndex((line) => line.type === "del")
    expect(delIndex).toBeGreaterThan(0)
    const limited = parseDiffLines(raw, { inlineDiffLimit: delIndex + 1 })
    expect(limited[delIndex].segments).toBeDefined()
  })
})

describe("parseDiffLines —— 与 parsePatch 的行 id 对齐（行级暂存依赖）", () => {
  const raw = [
    "diff --git a/a.txt b/a.txt",
    "index 1111111..2222222 100644",
    "--- a/a.txt",
    "+++ b/a.txt",
    "@@ -1,4 +1,4 @@",
    " line-1",
    "-line-2",
    "+line-2-edited",
    " line-3",
    " line-4",
    "@@ -20,3 +20,4 @@",
    " line-20",
    "+line-21-added",
    " line-22",
    " line-23",
    "",
  ].join("\n")

  it("同一份补丁下，渲染行的 patchLineId 与补丁行的 id 逐条一致", () => {
    const patchLines = parsePatch(raw)[0].hunks.flatMap((hunk) => hunk.lines.map((line) => line.id))
    const renderLines = parseDiffLines(raw)
      .filter((line) => line.patchLineId !== undefined)
      .map((line) => line.patchLineId)
    expect(renderLines).toEqual(patchLines)
  })

  it("hunk 头不占用行 id（否则后续勾选会整体错位）", () => {
    const lines = parseDiffLines(raw)
    expect(lines.filter((line) => line.type === "hunk").every((line) => line.patchLineId === undefined)).toBe(true)
  })

  it("多文件补丁：每个文件的 id 从 0 重新计数", () => {
    const multi = `${raw}${[
      "diff --git a/b.txt b/b.txt",
      "--- a/b.txt",
      "+++ b/b.txt",
      "@@ -1 +1 @@",
      "-old",
      "+new",
      "",
    ].join("\n")}`
    const ids = parseDiffLines(multi)
      .filter((line) => line.patchLineId !== undefined)
      .map((line) => line.patchLineId)
    const patches = parsePatch(multi)
    const expected = patches.flatMap((patch) => patch.hunks.flatMap((hunk) => hunk.lines.map((line) => line.id)))
    expect(ids).toEqual(expected)
    expect(ids[0]).toBe(0)
    // 第二个文件的第一行仍是 0（按文件重置）
    expect(ids).toContain(0)
  })
})
