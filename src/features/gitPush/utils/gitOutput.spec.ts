// src/features/gitPush/utils/gitOutput.spec.ts — git 命令输出解析单元测试
//
// 覆盖重点：porcelain v1 两位状态码语义（X 位优先、Y 位回退）、unmerged 组合
// 不重复计数、shortstat 为可选行（merge/空改动无该行）导致的记录切分差异。
import { describe, expect, it } from "vitest"
import {
  findBlockingUntracked,
  parseAheadBehind,
  parseCatFileBatch,
  parseBranches,
  parseChangesetDiff,
  parseCherryMark,
  parseCommitFiles,
  parseCommitLog,
  parseCommitNumstatZ,
  parseCommitShortStat,
  parseCommitShortStats,
  parseNumstatZ,
  parseRefSnapshot,
  parseStashList,
  parseWorktreeStatus,
  parseWorktreeStatusV2,
} from "./gitOutput"

/** 取数组首元素（tsconfig lib 为 ES2020，无 Array.prototype.at，故用索引替代） */
function first<T>(arr: T[]): T | undefined {
  return arr[0]
}

describe("parseAheadBehind", () => {
  it("空输入返回空映射（noUpstream / 无平台 ref 时 for-each-ref 静默空输出）", () => {
    expect(parseAheadBehind("").size).toBe(0)
    expect(parseAheadBehind("\n").size).toBe(0)
  })

  it("字段顺序为 <behind> <ahead>（与 rev-list --left-right 一致，勿颠倒）", () => {
    // 真实分叉仓库实测：落后 3、领先 2 时 for-each-ref 输出 "3 2"
    const r = parseAheadBehind("origin/main\x003 2")
    expect(r.get("origin/main")).toEqual({ behind: 3, ahead: 2 })
  })

  it("完全同步：0 0", () => {
    expect(parseAheadBehind("origin/main\x000 0").get("origin/main")).toEqual({ behind: 0, ahead: 0 })
  })

  it("多远程一次解析（单次 for-each-ref 覆盖全部平台）", () => {
    const raw = [
      "github/main\x000 5",
      "gitee/main\x002 0",
      "gitea/main\x000 0",
      "cnb/main\x001 1",
    ].join("\n")
    const r = parseAheadBehind(raw)
    expect(r.size).toBe(4)
    expect(r.get("github/main")).toEqual({ behind: 0, ahead: 5 })
    expect(r.get("gitee/main")).toEqual({ behind: 2, ahead: 0 })
    expect(r.get("cnb/main")).toEqual({ behind: 1, ahead: 1 })
  })

  it("NUL 分隔：分支名含空格时不错位", () => {
    const r = parseAheadBehind("origin/feature/my branch\x004 7")
    expect(r.get("origin/feature/my branch")).toEqual({ behind: 4, ahead: 7 })
  })

  it("带斜杠的分支名保留完整 refname", () => {
    const r = parseAheadBehind("origin/feature/x\x000 3")
    expect(r.get("origin/feature/x")).toEqual({ behind: 0, ahead: 3 })
  })

  it("无 NUL 分隔的异常行被忽略", () => {
    const r = parseAheadBehind("garbage-line-without-separator")
    expect(r.size).toBe(0)
  })

  it("缺字段时缺失项按 0 兜底", () => {
    expect(parseAheadBehind("origin/main\x007").get("origin/main")).toEqual({ behind: 7, ahead: 0 })
  })

  it("空 refname 的行被忽略", () => {
    expect(parseAheadBehind("\x000 0").size).toBe(0)
  })
})

describe("parseCatFileBatch（git cat-file --batch 二进制响应）", () => {
  it("按 size 精确切分含换行的二进制内容，并识别 missing", () => {
    const content = Buffer.from("第一行\n第二行\n看起来像头部 object blob 99\n", "utf8")
    const raw = Buffer.concat([
      Buffer.from(`aaa111 blob ${content.length}\n`),
      content,
      Buffer.from("\n"),
      Buffer.from("HEAD:缺失路径 missing\n"),
    ])
    const parsed = parseCatFileBatch(raw)
    expect(parsed).toHaveLength(2)
    expect(parsed[0]).toMatchObject({ object: "aaa111", type: "blob", size: content.length })
    expect(parsed[0].content?.equals(content)).toBe(true)
    expect(parsed[1]).toEqual({ object: "HEAD:缺失路径", type: "missing", size: 0, content: null })
  })

  it("截断的响应不继续猜测后续内容", () => {
    const content = "abc"
    const raw = Buffer.from(`bbb222 blob ${content.length + 2}\n${content}`)
    expect(parseCatFileBatch(raw)).toEqual([])
  })
})

describe("parseWorktreeStatus", () => {
  it("空输入返回空结果与零计数", () => {
    const r = parseWorktreeStatus("")
    expect(r.files).toEqual([])
    expect(r.stagedCount).toBe(0)
    expect(r.unstagedCount).toBe(0)
    expect(r.untrackedCount).toBe(0)
  })

  it("未跟踪文件：?? 两位置均为 ?，计入 untracked 而非 staged/unstaged", () => {
    const r = parseWorktreeStatus("?? new.txt")
    expect(r.files[0]).toMatchObject({ path: "new.txt", status: "untracked", staged: false, unstaged: false })
    expect(r.untrackedCount).toBe(1)
    expect(r.stagedCount).toBe(0)
    expect(r.unstagedCount).toBe(0)
  })

  it("已暂存修改：M 在 X 位，staged=true / unstaged=false", () => {
    const r = parseWorktreeStatus("M  a.txt")
    expect(r.files[0]).toMatchObject({ path: "a.txt", status: "modified", staged: true, unstaged: false })
    expect(r.stagedCount).toBe(1)
    expect(r.unstagedCount).toBe(0)
  })

  it("工作区修改：M 在 Y 位，staged=false / unstaged=true", () => {
    const r = parseWorktreeStatus(" M a.txt")
    expect(r.files[0]).toMatchObject({ path: "a.txt", status: "modified", staged: false, unstaged: true })
    expect(r.stagedCount).toBe(0)
    expect(r.unstagedCount).toBe(1)
  })

  it("AM（新增已暂存 + 工作区又改动）状态归属为 added 而非 modified", () => {
    // 这是 X 位优先判定的核心回归点：旧逻辑 xy.includes("M") 会误判为 modified
    const r = parseWorktreeStatus("AM a.txt")
    expect(r.files[0].status).toBe("added")
    expect(r.stagedCount).toBe(1)
    expect(r.unstagedCount).toBe(1)
  })

  it("RM（重命名已暂存 + 工作区又改动）状态归属为 renamed，且拆分新旧路径", () => {
    // 旧逻辑同样会吞成 modified 并跳过 " -> " 拆分
    const r = parseWorktreeStatus("RM old.txt -> new.txt")
    expect(r.files[0].status).toBe("renamed")
    expect(r.files[0].path).toBe("new.txt")
    expect(r.files[0].oldPath).toBe("old.txt")
  })

  it("R  重命名（无工作区改动）同样拆分新旧路径", () => {
    const r = parseWorktreeStatus("R  old.txt -> new.txt")
    expect(r.files[0]).toMatchObject({ status: "renamed", path: "new.txt", oldPath: "old.txt" })
  })

  it("MM（暂存与工作区均修改）同时计入两个计数", () => {
    const r = parseWorktreeStatus("MM a.txt")
    expect(r.files[0].status).toBe("modified")
    expect(r.stagedCount).toBe(1)
    expect(r.unstagedCount).toBe(1)
  })

  it("全部 7 种 unmerged 组合均判为 unmerged 且不计入 staged/unstaged", () => {
    // 冲突文件由 ConflictSection 单独呈现，重复计入会造成计数虚高
    for (const code of ["DD", "AU", "UD", "UA", "DU", "AA", "UU"]) {
      const r = parseWorktreeStatus(`${code} conflict.txt`)
      expect(r.files[0].status, `code=${code}`).toBe("unmerged")
      expect(r.stagedCount, `code=${code} stagedCount`).toBe(0)
      expect(r.unstagedCount, `code=${code} unstagedCount`).toBe(0)
      expect(r.untrackedCount, `code=${code} untrackedCount`).toBe(0)
    }
  })

  it("状态码 A / D / C / U 映射到对应类型", () => {
    expect(parseWorktreeStatus("A  a.txt").files[0].status).toBe("added")
    expect(parseWorktreeStatus("D  a.txt").files[0].status).toBe("deleted")
    expect(parseWorktreeStatus("C  a.txt").files[0].status).toBe("copied")
    expect(parseWorktreeStatus("UA a.txt").files[0].status).toBe("unmerged")
  })

  it("未识别状态码回退为 modified", () => {
    expect(parseWorktreeStatus("XY a.txt").files[0].status).toBe("modified")
  })

  it("多行输入逐行解析，计数累计", () => {
    const raw = ["M  a.txt", " M b.txt", "?? c.txt", "AM d.txt"].join("\n")
    const r = parseWorktreeStatus(raw)
    expect(r.files).toHaveLength(4)
    expect(r.stagedCount).toBe(2)   // a(X=M)、d(X=A)；b 的 M 在 Y 位、c 为未跟踪
    expect(r.unstagedCount).toBe(2) // b(Y=M)、d(Y=M)；a 已全部暂存、c 为未跟踪
    expect(r.untrackedCount).toBe(1)
  })

  it("空行被过滤", () => {
    expect(parseWorktreeStatus("M  a.txt\n\n\n M b.txt").files).toHaveLength(2)
  })

  it("含引号的路径被去引号（git 对特殊字符路径加引号）", () => {
    const r = parseWorktreeStatus("M  \"path with space.txt\"")
    expect(r.files[0].path).toBe("path with space.txt")
  })

  it("重命名两侧的路径各自去引号", () => {
    const r = parseWorktreeStatus("R  \"old name.txt\" -> \"new name.txt\"")
    expect(r.files[0].oldPath).toBe("old name.txt")
    expect(r.files[0].path).toBe("new name.txt")
  })

  it("非重命名状态即使路径含 \" -> \" 也不拆分", () => {
    const r = parseWorktreeStatus("M  weird -> name.txt")
    expect(r.files[0].oldPath).toBeUndefined()
    expect(r.files[0].path).toBe("weird -> name.txt")
  })

  it("路径为空的行被跳过", () => {
    expect(parseWorktreeStatus("M  ").files).toEqual([])
  })

  it("Y 位缺失（仅一位状态码）时按空格处理", () => {
    const r = parseWorktreeStatus("M")
    expect(r.files).toEqual([])
  })
})

describe("parseStashList", () => {
  it("解析 stash@{n}: message 形态", () => {
    const r = parseStashList("stash@{0}: WIP on main: abc123 init")
    expect(r).toEqual([{ index: 0, message: "WIP on main: abc123 init" }])
  })

  it("多条按行顺序，index 取自花括号内数字", () => {
    const raw = ["stash@{0}: first", "stash@{1}: second", "stash@{12}: twelfth"].join("\n")
    expect(parseStashList(raw).map((e) => e.index)).toEqual([0, 1, 12])
  })

  it("无法识别的行被忽略", () => {
    expect(parseStashList("garbage line\nstash@{0}: ok")).toHaveLength(1)
  })

  it("空输入返回空数组", () => {
    expect(parseStashList("")).toEqual([])
  })

  it("message 含冒号时完整保留", () => {
    expect(first(parseStashList("stash@{0}: WIP on main: a: b"))?.message).toBe("WIP on main: a: b")
  })

  it("message 前后空白被正则的 \\s* 吃掉", () => {
    expect(first(parseStashList("stash@{0}:    spaced"))?.message).toBe("spaced")
  })
})

describe("parseCommitLog", () => {
  /** 构造 6 行一组的 log 输出；末行为 `parents\x1frefs`，与 WorktreeOps 的格式串一致 */
  const makeEntry = (hash: string, subject: string, parents: string, refs = ""): string =>
    [hash, subject, "Author", "2 days ago", "2026-07-06T16:19:23+08:00", `${parents}\u001f${refs}`].join("\n")

  it("解析单条记录的全部字段", () => {
    const r = parseCommitLog(makeEntry("abc123", "feat: x", "p1"))
    expect(r).toEqual([{
      hash: "abc123",
      message: "feat: x",
      author: "Author",
      relativeDate: "2 days ago",
      date: "2026-07-06T16:19:23+08:00",
      isMerge: false,
      parents: ["p1"],
      refs: [],
    }])
  })

  it("解析父 hash 与引用装饰", () => {
    const [entry] = parseCommitLog(makeEntry("h", "merge", "p1 p2", "HEAD -> main, origin/main, tag: v1"))
    expect(entry.parents).toEqual(["p1", "p2"])
    expect(entry.refs).toEqual(["HEAD -> main", "origin/main", "tag: v1"])
    expect(entry.isMerge).toBe(true)
  })

  it("单父提交 isMerge=false", () => {
    expect(parseCommitLog(makeEntry("h", "s", "p1"))[0].isMerge).toBe(false)
  })

  it("多父提交 isMerge=true（%P 父 hash 空格分隔）", () => {
    const [entry] = parseCommitLog(makeEntry("h", "s", "p1 p2"))
    expect(entry.parents).toEqual(["p1", "p2"])
    expect(entry.isMerge).toBe(true)
  })

  it("根提交（父 hash 为空）parents/refs 均为空数组", () => {
    const [entry] = parseCommitLog(makeEntry("h", "s", ""))
    expect(entry.isMerge).toBe(false)
    expect(entry.parents).toEqual([])
    expect(entry.refs).toEqual([])
  })

  it("根提交且无引用时末行是纯分隔符，记录不丢", () => {
    const raw = makeEntry("h", "init", "", "")
    expect(raw.endsWith("\u001f")).toBe(true)
    expect(parseCommitLog(raw)).toHaveLength(1)
  })

  it("多条记录按固定 6 行切分，顺序保持", () => {
    const raw = [makeEntry("h1", "s1", "p"), makeEntry("h2", "s2", "p")].join("\n")
    const r = parseCommitLog(raw)
    expect(r.map((e) => e.hash)).toEqual(["h1", "h2"])
    expect(r.map((e) => e.message)).toEqual(["s1", "s2"])
  })

  it("末尾不足 6 行的残块被丢弃（不产出半条记录）", () => {
    const raw = makeEntry("h1", "s1", "p") + "\n" + ["h2", "s2", "Author"].join("\n")
    expect(parseCommitLog(raw)).toHaveLength(1)
  })

  it("末尾根提交的旧格式父行被整体剥掉时仍能解析", () => {
    // 旧格式 `%p` 为空的根提交，execGit 剥掉末尾换行后只剩 5 行；
    // 新格式末行有 0x1f 不会为空，这里保留兼容旧数据的断言。
    const rootWithoutParent = ["h2", "s2", "Author", "2 days ago", "2026-07-06T16:19:23+08:00"].join("\n")
    const raw = [makeEntry("h1", "s1", "p"), rootWithoutParent].join("\n")
    const r = parseCommitLog(raw)
    expect(r.map((e) => e.hash)).toEqual(["h1", "h2"])
    expect(r[1].isMerge).toBe(false)
    expect(r[1].parents).toEqual([])
    expect(r[1].refs).toEqual([])
  })

  it("单提交仓库（唯一记录就是根提交）也必须返回该条", () => {
    const only = ["h1", "init", "Author", "now", "2026-07-06T16:19:23+08:00"].join("\n")
    expect(parseCommitLog(only).map((e) => e.hash)).toEqual(["h1"])
  })

  it("空输入返回空数组", () => {
    expect(parseCommitLog("")).toEqual([])
  })

  it("父 hash 含多余空白时仍正确判定 merge", () => {
    const [entry] = parseCommitLog(makeEntry("h", "s", "  p1   p2  "))
    expect(entry.parents).toEqual(["p1", "p2"])
    expect(entry.isMerge).toBe(true)
  })

  it("兼容旧格式：末行没有 0x1f 时整行按父 hash 处理", () => {
    const old = ["h", "s", "Author", "now", "2026-07-06T16:19:23+08:00", "p1 p2"].join("\n")
    const [entry] = parseCommitLog(old)
    expect(entry.parents).toEqual(["p1", "p2"])
    expect(entry.refs).toEqual([])
    expect(entry.isMerge).toBe(true)
  })

  it("引用名含逗号但不含空格时不被拆分", () => {
    const [entry] = parseCommitLog(makeEntry("h", "s", "p", "feature,a, main"))
    expect(entry.refs).toEqual(["feature,a", "main"])
  })
})

describe("parseCommitShortStats", () => {
  it("空输入返回空 Map", () => {
    expect(parseCommitShortStats("").size).toBe(0)
  })

  it("完整 shortstat 行（增删俱全）", () => {
    const raw = "\x01abc123\n 3 files changed, 10 insertions(+), 5 deletions(-)"
    const s = parseCommitShortStats(raw)
    expect(s.get("abc123")).toEqual({ files: 3, insertions: 10, deletions: 5 })
  })

  it("merge / 空改动提交无 shortstat 行 → 不登记（UI 据此跳过悬停提示）", () => {
    const s = parseCommitShortStats("\x01abc123")
    expect(s.has("abc123")).toBe(false)
    expect(s.size).toBe(0)
  })

  it("仅有 insertions 时 deletions 按 0", () => {
    const s = parseCommitShortStats("\x01h\n 1 file changed, 7 insertions(+)")
    expect(s.get("h")).toEqual({ files: 1, insertions: 7, deletions: 0 })
  })

  it("仅有 deletions 时 insertions 按 0", () => {
    const s = parseCommitShortStats("\x01h\n 1 file changed, 4 deletions(-)")
    expect(s.get("h")).toEqual({ files: 1, insertions: 0, deletions: 4 })
  })

  it("单数拼写（1 file changed / 1 insertion / 1 deletion）不因复数正则失配而漏取", () => {
    const s = parseCommitShortStats("\x01h\n 1 file changed, 1 insertion(+), 1 deletion(-)")
    expect(s.get("h")).toEqual({ files: 1, insertions: 1, deletions: 1 })
  })

  it("多条记录各自独立（0x01 分隔而非换行切分）", () => {
    const raw = "\x01h1\n 1 file changed, 2 insertions(+)\x01h2\n 2 files changed, 3 insertions(+), 4 deletions(-)"
    const s = parseCommitShortStats(raw)
    expect(s.get("h1")).toEqual({ files: 1, insertions: 2, deletions: 0 })
    expect(s.get("h2")).toEqual({ files: 2, insertions: 3, deletions: 4 })
  })

  it("merge 记录夹在两条正常记录之间不使后续记录错位（旧固定行数切分会错位）", () => {
    const raw = "\x01h1\n 1 file changed, 1 insertion(+)\x01mergehash\x01h3\n 5 files changed, 9 insertions(+), 2 deletions(-)"
    const s = parseCommitShortStats(raw)
    expect(s.get("h1")).toEqual({ files: 1, insertions: 1, deletions: 0 })
    expect(s.has("mergehash")).toBe(false)
    expect(s.get("h3")).toEqual({ files: 5, insertions: 9, deletions: 2 })
  })

  it("记录首尾换行与空白被容错", () => {
    const s = parseCommitShortStats("\n\x01  h  \n  1 file changed, 2 insertions(+)  \n")
    expect(s.get("h")).toEqual({ files: 1, insertions: 2, deletions: 0 })
  })

  it("空记录块被跳过", () => {
    expect(parseCommitShortStats("\x01\x01\x01").size).toBe(0)
  })

  it("大数字（千位分隔不含逗号的 git 原始输出）正确解析", () => {
    const s = parseCommitShortStats("\x01h\n 1234 files changed, 56789 insertions(+), 43210 deletions(-)")
    expect(s.get("h")).toEqual({ files: 1234, insertions: 56789, deletions: 43210 })
  })
})

// 单条按需取数（`git show --shortstat --format=`）：悬停某条提交时才会走到这里。
// 与批量解析共用 parseShortStatLine，本组用例同时锁「两种入口口径一致」，防止两套解析漂移。
describe("parseCommitShortStat", () => {
  it("完整 shortstat 行（git show 输出可能带首尾空白）", () => {
    expect(parseCommitShortStat(" 3 files changed, 10 insertions(+), 5 deletions(-)\n"))
      .toEqual({ files: 3, insertions: 10, deletions: 5 })
  })

  it("仅插入或仅删除时缺项按 0", () => {
    expect(parseCommitShortStat(" 1 file changed, 7 insertions(+)")).toEqual({ files: 1, insertions: 7, deletions: 0 })
    expect(parseCommitShortStat(" 1 file changed, 4 deletions(-)")).toEqual({ files: 1, insertions: 0, deletions: 4 })
  })

  it("单数拼写（1 file changed / 1 insertion / 1 deletion）不因复数正则失配而漏取", () => {
    expect(parseCommitShortStat(" 1 file changed, 1 insertion(+), 1 deletion(-)"))
      .toEqual({ files: 1, insertions: 1, deletions: 1 })
  })

  it("空输出（merge / 空改动提交）返回 null，与批量「不登记」同口径", () => {
    expect(parseCommitShortStat("")).toBeNull()
    expect(parseCommitShortStat("   \n")).toBeNull()
  })

  it("与批量解析结果一致（同一行分别走两个入口）", () => {
    const line = " 5 files changed, 9 insertions(+), 2 deletions(-)"
    expect(parseCommitShortStat(line)).toEqual(parseCommitShortStats(`\x01h\n${line}`).get("h"))
  })
})

describe("parseCommitFiles", () => {
  it("空输入返回空数组", () => {
    expect(parseCommitFiles("")).toEqual([])
  })

  it("修改行（M）解析为 modified", () => {
    expect(parseCommitFiles("M\tsrc/a.ts")).toEqual([
      { path: "src/a.ts", status: "modified", staged: false, oldPath: undefined },
    ])
  })

  it("新增 / 删除行映射正确", () => {
    expect(parseCommitFiles("A\tnew.ts")[0].status).toBe("added")
    expect(parseCommitFiles("D\told.ts")[0].status).toBe("deleted")
    expect(parseCommitFiles("C100\tx.ts\ty.ts")[0].status).toBe("copied")
    expect(parseCommitFiles("U\tc.ts")[0].status).toBe("unmerged")
  })

  it("R100 重命名：状态取首字母，路径取末列，oldPath 取中间列", () => {
    const r = parseCommitFiles("R100\told.ts\tnew.ts")
    expect(r[0]).toMatchObject({ status: "renamed", path: "new.ts", oldPath: "old.ts" })
  })

  it("重命名带相似度数字不干扰状态判定", () => {
    expect(parseCommitFiles("R087\ta\tb")[0].status).toBe("renamed")
  })

  it("非重命名状态即使有三列也不设置 oldPath", () => {
    expect(parseCommitFiles("M\tweird\tpath")[0].oldPath).toBeUndefined()
  })

  it("路径含 tab 时取末列（parts.slice 语义）", () => {
    const r = parseCommitFiles("M\tweird\tname.ts")
    expect(r[0].path).toBe("name.ts")
  })

  it("列数不足 2 的行被跳过", () => {
    expect(parseCommitFiles("M\nA\tsrc/b.ts")).toHaveLength(1)
  })

  it("多条变更逐行解析", () => {
    const raw = ["M\tsrc/a.ts", "A\tsrc/b.ts", "D\tsrc/c.ts"].join("\n")
    expect(parseCommitFiles(raw).map((f) => f.status)).toEqual(["modified", "added", "deleted"])
  })

  it("状态首字母小写也正确映射（charAt(0).toUpperCase）", () => {
    expect(parseCommitFiles("m\tx.ts")[0].status).toBe("modified")
  })

  it("未知状态字母回退为 modified", () => {
    expect(parseCommitFiles("Z\tx.ts")[0].status).toBe("modified")
  })
})

describe("parseBranches", () => {
  it("NUL 分隔名称与当前标记，* 表示当前分支", () => {
    const r = parseBranches("main\0*\ndev\0")
    expect(r).toEqual([
      { name: "main", current: true },
      { name: "dev", current: false },
    ])
  })

  it("空行被过滤", () => {
    expect(parseBranches("main\0*\n\ndev\0")).toHaveLength(2)
  })

  it("空输入返回空数组", () => {
    expect(parseBranches("")).toEqual([])
  })

  it("非当前分支的 head 字段非 * 即为 false", () => {
    expect(parseBranches("feature/x\0 \nmain\0*")[0].current).toBe(false)
  })

  it("分支名含斜杠（feature/x）完整保留", () => {
    expect(parseBranches("feature/login\0*")[0].name).toBe("feature/login")
  })

  it("第三段为上游短名；未设置上游时不写字段", () => {
    const r = parseBranches("main\0*\0origin/main\nfeature/x\0 \0")
    expect(r[0]).toEqual({
      name: "main",
      current: true,
      upstream: "origin/main",
    })
    // 空上游不落成空串字段：保持旧调用方的对象形状稳定
    expect("upstream" in r[1]).toBe(false)
  })
})

// ── porcelain v2 ──
// 下方所有 raw 样本均为**真实 git 输出**（git 2.53 / Windows 实测采集），
// 不是手写构造，以确保字段顺序与分隔符与 git 实际行为一致。
describe("parseWorktreeStatusV2", () => {
  it("空仓库：branch 仍为 master（尚无提交≠detached），未跟踪文件计入 untracked", () => {
    // 实测样本：空仓库时 git 输出 "# branch.oid (initial)" 但 "# branch.head master"，
    // 即**分支名正常存在**，只是尚无任何提交。`(initial)` 只出现在 oid 行，不影响分支名。
    const raw = [
      "# branch.oid (initial)",
      "# branch.head master",
      "? untracked.txt",
    ].join("\n")
    const r = parseWorktreeStatusV2(raw)
    expect(r.branch).toBe("master")
    expect(r.untrackedCount).toBe(1)
    expect(r.stagedCount).toBe(0)
    expect(r.unstagedCount).toBe(0)
    expect(first(r.files)?.status).toBe("untracked")
    expect(first(r.files)?.path).toBe("untracked.txt")
  })

  it("已跟踪文件未暂存修改：unstaged 计数 1，status=modified", () => {
    // 实测样本
    const raw = [
      "# branch.oid e1c1d03e1b561cfd3103a4a451e9dcbca8c5fe61",
      "# branch.head master",
      "1 .M N... 100644 100644 100644 587be6b4c3f93f93c489c0111bba5596147a26cb 587be6b4c3f93f93c489c0111bba5596147a26cb untracked.txt",
    ].join("\n")
    const r = parseWorktreeStatusV2(raw)
    expect(r.branch).toBe("master")
    expect(r.unstagedCount).toBe(1)
    expect(r.stagedCount).toBe(0)
    expect(first(r.files)?.staged).toBe(false)
    expect(first(r.files)?.unstaged).toBe(true)
    expect(first(r.files)?.status).toBe("modified")
  })

  it("已暂存修改：staged 计数 1（与 v1 的 M. 语义一致）", () => {
    const raw = [
      "# branch.oid e1c1d03e1b561cfd3103a4a451e9dcbca8c5fe61",
      "# branch.head master",
      "1 M. N... 100644 100644 100644 587be6b4c3f93f93c489c0111bba5596147a26cb 2e0996000b7e9019eabcad29391bf0f5c7702f0b untracked.txt",
    ].join("\n")
    const r = parseWorktreeStatusV2(raw)
    expect(r.stagedCount).toBe(1)
    expect(r.unstagedCount).toBe(0)
    expect(first(r.files)?.staged).toBe(true)
  })

  it("重命名：新路径在前、旧路径取 TAB 之后（与 v1 的 old -> new 相反）", () => {
    // 实测样本：2 R. N... ... R100 new.txt<TAB>old.txt
    const raw = [
      "# branch.oid 7b071b5eb2aca8aae66d2828a698198ce1202aa7",
      "# branch.head master",
      "2 R. N... 100644 100644 100644 d95f3ad14dee633a758d2e331151e950dd13e4ed d95f3ad14dee633a758d2e331151e950dd13e4ed R100 new.txt\told.txt",
    ].join("\n")
    const r = parseWorktreeStatusV2(raw)
    const f = first(r.files)
    expect(f?.path).toBe("new.txt")
    expect(f?.oldPath).toBe("old.txt")
    expect(f?.status).toBe("renamed")
    expect(r.stagedCount).toBe(1)
  })

  it("合并冲突：status=unmerged，只进 files 不计 staged/unstaged（与 v1 的 UU 一致）", () => {
    // 实测样本
    const raw = [
      "# branch.oid 3fbff3d4955401f4a27f29dfcba1fa718179645d",
      "# branch.head master",
      "u UU N... 100644 100644 100644 100644 df967b96a579e45a18b8251732d16804b2e56a55 9b01248a066effff08e5628ee3fdffe444d65668 bd0d0b18d3eed39216d05df4fd7966e1501eaf73 f.txt",
    ].join("\n")
    const r = parseWorktreeStatusV2(raw)
    expect(first(r.files)?.status).toBe("unmerged")
    expect(first(r.files)?.path).toBe("f.txt")
    expect(r.stagedCount).toBe(0)
    expect(r.unstagedCount).toBe(0)
    expect(r.files).toHaveLength(1)
  })

  it("detached HEAD：branch 归一化为空串（不能是字面量 (detached)）", () => {
    // 实测样本 detached 时 v2 输出 "# branch.head (detached)"。
    // 归一化为空串是**下游正确性前提**：checkPushStatus 依赖空分支名提前返回，
    // 否则会构造 remote/HEAD...HEAD 触发 ambiguous argument 误判 noUpstream。
    const raw = [
      "# branch.oid 103d68e02b8d6491986a1079dd966abf0f9c3a98",
      "# branch.head (detached)",
    ].join("\n")
    const r = parseWorktreeStatusV2(raw)
    expect(r.branch).toBe("")
  })

  it("branch.ab / upstream 头部行被忽略，不影响工作区状态", () => {
    const raw = [
      "# branch.oid 650b85b47adc7cd45686c719d0418af09f302eba",
      "# branch.head master",
      "# branch.upstream gitee/master",
      "# branch.ab +0 -0",
    ].join("\n")
    const r = parseWorktreeStatusV2(raw)
    expect(r.branch).toBe("master")
    expect(r.files).toEqual([])
    expect(r.stagedCount).toBe(0)
  })

  it("忽略项（以 ! 开头）不进入 files", () => {
    const raw = [
      "# branch.head master",
      "! ignored.log",
      "? real.txt",
    ].join("\n")
    const r = parseWorktreeStatusV2(raw)
    expect(r.files).toHaveLength(1)
    expect(first(r.files)?.path).toBe("real.txt")
  })

  it("路径含空格时完整保留（按字段切分而非按首个空格取余）", () => {
    const raw = [
      "# branch.head master",
      "1 .M N... 100644 100644 100644 aaaa bbbb my file name.txt",
    ].join("\n")
    const r = parseWorktreeStatusV2(raw)
    expect(first(r.files)?.path).toBe("my file name.txt")
  })

  it("空输入安全返回全零（不抛错）", () => {
    const r = parseWorktreeStatusV2("")
    expect(r).toEqual({
      files: [],
      stagedCount: 0,
      unstagedCount: 0,
      untrackedCount: 0,
      branch: "",
    })
  })

  it("未知行类型被跳过而非整块失败（前向兼容 git 新增行类型）", () => {
    const raw = [
      "# branch.head master",
      "X something unknown",
      "? a.txt",
    ].join("\n")
    const r = parseWorktreeStatusV2(raw)
    expect(r.branch).toBe("master")
    expect(r.untrackedCount).toBe(1)
  })

  // ── `-z` 模式（生产路径）：记录以 NUL 终止，rename 的两个路径是两个独立记录 ──
  // 下方样本按真实 `git status --porcelain=v2 --branch -z` 的字节结构采集
  // （git 2.53 / Windows：头部行同样以 NUL 结尾；`2 ... R100 b.txt\0a.txt\0`）。

  it("-z：头部行与普通项均以 NUL 分隔，分支名与状态照常解析", () => {
    const raw = [
      "# branch.oid 7e0baf23d3480d7ca926add6e6afc0baf753c3a\0",
      "# branch.head master\0",
      "1 .M N... 100644 100644 100644 587be6b4c3f93f93c489c0111bba5596147a26cb 587be6b4c3f93f93c489c0111bba5596147a26cb a.txt\0",
      "? c.txt\0",
      "? d e.txt\0",
    ].join("")
    const r = parseWorktreeStatusV2(raw)
    expect(r.branch).toBe("master")
    expect(r.unstagedCount).toBe(1)
    expect(r.untrackedCount).toBe(2)
    expect(r.files.map((f) => f.path)).toEqual(["a.txt", "c.txt", "d e.txt"])
  })

  it("-z：重命名的新/旧路径是两个 NUL 记录，旧路径不得被当成新记录解析", () => {
    // 实测：2 R. N... ... R100 b.txt\0a.txt\0
    const raw = [
      "# branch.head master\0",
      "2 R. N... 100644 100644 100644 78981922613b2afb6025042ff6bd878ac1994e85 78981922613b2afb6025042ff6bd878ac1994e85 R100 b.txt\0",
      "a.txt\0",
    ].join("")
    const r = parseWorktreeStatusV2(raw)
    expect(r.files).toHaveLength(1)
    expect(first(r.files)?.path).toBe("b.txt")
    expect(first(r.files)?.oldPath).toBe("a.txt")
    expect(first(r.files)?.status).toBe("renamed")
    expect(r.stagedCount).toBe(1)
  })

  it("-z：文件名含换行/制表符时记录边界不被切断（文本格式下会错位）", () => {
    // 文本格式下路径里的换行会把一条记录劈成两条；-z 用 NUL 定界后长度、路径都完整
    const weird = "nl\nname\twith\ttab.txt"
    const record = "1 A. N... 000000 100644 100644 0000000000000000000000000000000000000000 587be6b4c3f93f93c489c0111bba5596147a26cb " + weird
    const raw = ["# branch.head master", record, "? plain.txt"].join("\0")
    const r = parseWorktreeStatusV2(raw)
    expect(r.files).toHaveLength(2)
    expect(first(r.files)?.path).toBe(weird)
    expect(r.files.map((f) => f.path)).toContain("plain.txt")
    expect(r.untrackedCount).toBe(1)
  })

  it("-z：detached 与空仓库的头部行同样归一化为空串", () => {
    const r = parseWorktreeStatusV2("# branch.oid abc\0# branch.head (detached)\0")
    expect(r.branch).toBe("")
  })
})

describe("parseChangesetDiff", () => {
  const chunk = (path: string, body = "@@ -1 +1 @@\n-a\n+b") =>
    [`diff --git a/${path} b/${path}`, "index 111..222 100644", `--- a/${path}`, `+++ b/${path}`, body].join("\n")

  it("空输入返回空 Map", () => {
    expect(parseChangesetDiff("").size).toBe(0)
  })

  it("多文件按 diff --git 切块，键为新文件路径", () => {
    const raw = [chunk("a.ts"), chunk("src/b.ts")].join("\n")
    const map = parseChangesetDiff(raw)
    expect([...map.keys()]).toEqual(["a.ts", "src/b.ts"])
    expect(map.get("src/b.ts")).toContain("@@ -1 +1 @@")
  })

  it("重命名取目标路径", () => {
    const raw = [
      "diff --git a/old.ts b/new.ts",
      "similarity index 90%",
      "rename from old.ts",
      "rename to new.ts",
      "--- a/old.ts",
      "+++ b/new.ts",
      "@@ -1 +1 @@",
      "-a",
      "+b",
    ].join("\n")
    expect([...parseChangesetDiff(raw).keys()]).toEqual(["new.ts"])
  })

  it("100% 重命名（无 ---/+++ 行）回退 rename to", () => {
    const raw = [
      "diff --git a/old.ts b/new.ts",
      "similarity index 100%",
      "rename from old.ts",
      "rename to new.ts",
    ].join("\n")
    expect([...parseChangesetDiff(raw).keys()]).toEqual(["new.ts"])
  })

  it("删除文件取 --- 侧的旧路径", () => {
    const raw = [
      "diff --git a/gone.ts b/gone.ts",
      "deleted file mode 100644",
      "--- a/gone.ts",
      "+++ /dev/null",
      "@@ -1 +0,0 @@",
      "-a",
    ].join("\n")
    expect([...parseChangesetDiff(raw).keys()]).toEqual(["gone.ts"])
  })

  it("二进制文件（只有 diff --git 行）也能取到路径", () => {
    const raw = [
      "diff --git a/logo.png b/logo.png",
      "index 111..222 100644",
      "Binary files a/logo.png and b/logo.png differ",
    ].join("\n")
    expect([...parseChangesetDiff(raw).keys()]).toEqual(["logo.png"])
  })

  it("含空格的路径剥掉 git 追加的行尾制表符", () => {
    const raw = [
      "diff --git a/my file.ts b/my file.ts",
      "index 111..222 100644",
      "--- a/my file.ts\t",
      "+++ b/my file.ts\t",
      "@@ -1 +1 @@",
      "-a",
      "+b",
    ].join("\n")
    expect([...parseChangesetDiff(raw).keys()]).toEqual(["my file.ts"])
  })

  it("正文里恰好形如 +++ b/x 的行不参与路径判定", () => {
    const raw = [
      "diff --git a/a.ts b/a.ts",
      "index 111..222 100644",
      "--- a/a.ts",
      "+++ b/a.ts",
      "@@ -1,2 +1,2 @@",
      "-x",
      "+++ b/fake.ts",
      " y",
    ].join("\n")
    expect([...parseChangesetDiff(raw).keys()]).toEqual(["a.ts"])
  })
})

describe("findBlockingUntracked", () => {
  it("同路径的未跟踪文件会被 reset --hard 覆盖", () => {
    expect(findBlockingUntracked(["a.ts", "b.ts"], ["b.ts", "c/d.ts"])).toEqual(["b.ts"])
  })

  it("未跟踪文件挡住远端目录时同样会被覆盖", () => {
    expect(findBlockingUntracked(["config"], ["config/app.yaml"])).toEqual(["config"])
  })

  it("不冲突的未跟踪文件保持原样（构建产物、.env 不应阻塞判断拉取）", () => {
    expect(findBlockingUntracked([".env", "dist/app.js"], ["src/index.ts", "dist2/x.js"])).toEqual([])
  })

  it("空输入返回空（无未跟踪或无远端文件时无需拦截）", () => {
    expect(findBlockingUntracked([], ["a.ts"])).toEqual([])
    expect(findBlockingUntracked(["a.ts"], [])).toEqual([])
  })
})

describe("parseRefSnapshot（本地分支 + 远程跟踪 ref 一次取齐）", () => {
  const NUL = "\0"

  it("切分本地分支与远程 ref，并保留 sha 与当前分支标记", () => {
    const raw = [
      `refs/heads/main${NUL}aaa${NUL}*`,
      `refs/heads/feature/login${NUL}bbb${NUL} `,
      `refs/remotes/origin/main${NUL}aaa${NUL} `,
      `refs/remotes/origin/feature/login${NUL}bbb${NUL} `,
    ].join("\n")
    const snap = parseRefSnapshot(raw, ["origin"])
    expect(snap.branches).toEqual([
      { name: "main", sha: "aaa", current: true },
      { name: "feature/login", sha: "bbb", current: false },
    ])
    expect(snap.remoteRefs).toEqual([
      { remote: "origin", branch: "main", sha: "aaa" },
      { remote: "origin", branch: "feature/login", sha: "bbb" },
    ])
  })

  it("远程名/分支名都含斜杠时按最长前缀切分", () => {
    const raw = [
      `refs/remotes/company/origin/main${NUL}ccc${NUL} `,
      `refs/remotes/company/origin/feature/x${NUL}ddd${NUL} `,
    ].join("\n")
    const snap = parseRefSnapshot(raw, ["company/origin", "company"])
    expect(snap.remoteRefs).toEqual([
      { remote: "company/origin", branch: "main", sha: "ccc" },
      { remote: "company/origin", branch: "feature/x", sha: "ddd" },
    ])
  })

  it("未知远程名回落首段；origin/HEAD 这类符号 ref 被剔除", () => {
    const raw = [
      `refs/remotes/backup/main${NUL}eee${NUL} `,
      `refs/remotes/origin/HEAD${NUL}aaa${NUL} `,
    ].join("\n")
    const snap = parseRefSnapshot(raw, [])
    expect(snap.remoteRefs).toEqual([{ remote: "backup", branch: "main", sha: "eee" }])
  })

  it("空输出返回空快照", () => {
    expect(parseRefSnapshot("", ["origin"])).toEqual({ branches: [], remoteRefs: [] })
  })
})

describe("parseNumstatZ（--numstat -z）", () => {
  const NUL = "\0"

  it("普通文件、二进制与含空格路径", () => {
    const raw = [
      `3\t0\ta.ts`,
      `-\t-\tlogo.png`,
      `1\t2\tmy file.ts`,
      "",
    ].join(NUL)
    expect(parseNumstatZ(raw)).toEqual({
      "a.ts": { add: 3, del: 0, binary: false },
      "logo.png": { add: 0, del: 0, binary: true },
      "my file.ts": { add: 1, del: 2, binary: false },
    })
  })

  it("重命名：空路径段后依次是旧路径与新路径，取新路径为键", () => {
    const raw = [`5\t5\t`, `old/name.ts`, `new/name.ts`, ""].join(NUL)
    expect(parseNumstatZ(raw)).toEqual({
      "new/name.ts": { add: 5, del: 5, binary: false },
    })
  })

  it("空输出与残缺条目安全忽略", () => {
    expect(parseNumstatZ("")).toEqual({})
    expect(parseNumstatZ(`bad-line${NUL}`)).toEqual({})
  })
})

describe("parseCherryMark（--left-right --cherry-mark）", () => {
  it("区分内容等价（=）与单侧提交（< / >），三者都算已比对", () => {
    const raw = [
      "=a34042ecb1c1b4c10865bc7544bf0266545da6e4",
      "<84af0d633395166ae40fb85bedba427800c052b1",
      ">fb43b331444b66dfff1c674868d6591dab5e00b3",
      "",
    ].join("\n")
    const result = parseCherryMark(raw)
    expect([...result.equivalent]).toEqual(["a34042ecb1c1b4c10865bc7544bf0266545da6e4"])
    expect(result.checked.size).toBe(3)
  })

  it("空输出、缺 hash、非标记行都安全忽略（不能把噪声当提交）", () => {
    expect(parseCherryMark("").checked.size).toBe(0)
    const result = parseCherryMark(["=", "=not-a-hash", "random line", "  "].join("\n"))
    expect(result.checked.size).toBe(0)
  })
})

describe("parseCommitNumstatZ（git log --numstat -z，提交 → 文件 + 增删行数）", () => {
  const NUL = "\0"
  const SOH = "\u0001"

  it("多条提交：hash 切换、每条独立累计、路径可含空格", () => {
    // `-z` 下格式串的换行会落在下一条记录开头，构造真实形态让解析器负责剥除
    const raw = [
      `${SOH}aaa111`,
      `\n3\t1\tsrc/a.ts`,
      `2\t0\tmy file.ts`,
      `${SOH}bbb222`,
      `\n-\t-\tlogo.png`,
      `${SOH}ccc333`,
      "",
    ].join(NUL)
    const map = parseCommitNumstatZ(raw)
    expect(map.size).toBe(3)
    expect(map.get("aaa111")).toEqual({
      filePaths: ["src/a.ts", "my file.ts"],
      add: 5,
      del: 1,
    })
    // 二进制不参与行数累计：显示 0/0 是事实（无法按行统计），不是「没改」
    expect(map.get("bbb222")).toEqual({ filePaths: ["logo.png"], add: 0, del: 0 })
    // merge 提交在 git 侧没有 numstat 行：保留空条目，调用方据此不显示规模
    expect(map.get("ccc333")).toEqual({ filePaths: [], add: 0, del: 0 })
  })

  it("路径含制表符时只按前两个 tab 切分，不破坏路径", () => {
    const raw = [`${SOH}f00`, `\n4\t2\tdir/tab\tinside.ts`, ""].join(NUL)
    expect(parseCommitNumstatZ(raw).get("f00")).toEqual({
      filePaths: ["dir/tab\tinside.ts"],
      add: 4,
      del: 2,
    })
  })

  it("空输出、无 hash 标记的残留记录、残缺行都安全忽略", () => {
    expect(parseCommitNumstatZ("").size).toBe(0)
    const raw = [`${SOH}d11`, `\nnot-a-numstat-line`, ""].join(NUL)
    expect(parseCommitNumstatZ(raw).get("d11")).toEqual({ filePaths: [], add: 0, del: 0 })
    expect(parseCommitNumstatZ(`1\t1\ta.ts${NUL}`).size).toBe(0)
  })
})
