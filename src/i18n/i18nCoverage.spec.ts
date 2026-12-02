/**
 * i18n 死键护栏（gitPush 分组）—— 插件仓
 *
 * 事故背景：清理线两次以「移除未使用文案」为由删掉 `repoCleanThresholdTitle`
 * （`e80386f7`、之后又一次），而 `RepoCleanToolbar.vue` 一直在 `i18n.repoCleanThresholdTitle`
 * 引用它，删掉后 tooltip 静默变空。根因有两条：
 *   1) 清理器只搜 `.ts`，没扫 `.vue` 模板里的 `i18n.xxx`；
 *   2) `i18n` 是 `Record<string, any>`（`GitPushManager.getPanelI18n()` 返回 `pluginI18n.gitPush`），
 *      typecheck 既抓不到「引用了不存在的键」，也抓不到「键被删了但还有引用」。
 *
 * 本护栏查**两个方向**：
 *   正向（JSON → 源码）：分组里每个键必须被源码字面引用，或在动态取键白名单里，
 *        或在 KNOWN_DEAD_KEYS 存量基线里（基线之外的死键 = 新增死键，会红）。
 *   反向（源码 → JSON）：源码里 `i18n.X` / `i18n["X"]` 的每个引用必须存在于分组里，
 *        或在 KNOWN_MISSING_REFS 存量基线里（基线之外的缺失 = 疑似误删，会红）。
 *
 * ⚠️ 反向这条才是本次事故的直接防线：只做正向时，删掉一个「仍被引用」的键不会让任何断言变红
 * （键从集合里消失，正向只检查「还在集合里的键有没有人用」）。桌面端那份实现只有正向，所以
 * 它抓不到这次的事故类型，这里补上了反向。
 *
 * 判据是「标识符边界」而不是裸子串：`fetchError` 不会因为仓里存在 `fetchErrors` 变量就算被引用。
 *
 * 已知局限（有意选择）：不剥注释与字符串，注释里出现的键名也算引用。宁可漏报（死键没被抓到），
 * 也不制造假红让人去改无关文件。
 */
import { readFileSync, readdirSync } from "node:fs"
import { dirname, extname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"

/** 本文件所在目录：src/i18n */
const HERE = dirname(fileURLToPath(import.meta.url))
/** 仓库根 */
const REPO_ROOT = resolve(HERE, "../..")
/** 源码根：src */
const SRC_ROOT = resolve(HERE, "..")
/**
 * 合并后的文案表（构建期由 scripts/merge-i18n.mjs 从 src/i18n/zh_CN/*.json 分片合并而来）。
 * ⚠️ 它是**产物**，真源是下面的分片；vite.config.ts 的 buildStart 会跑 merge-i18n，
 * 每次 `pnpm dev` / `pnpm build` 都用分片重写它。只改产物、不改分片 = 下次构建就丢。
 */
const I18N_JSON = join(HERE, "zh_CN.json")
/** gitPush 分片（真源） */
const I18N_SHARD = join(HERE, "zh_CN", "gitPush.json")
/** gitPush 业务代码根：反向扫描只在这里做，其它 feature 有各自的 i18n 命名空间 */
const GIT_PUSH_SRC = join(SRC_ROOT, "features", "gitPush")
const SELF = resolve(fileURLToPath(import.meta.url))

/**
 * 参与「字面引用」判定的扩展名。
 * 刻意不含 .json：zh_CN.json 本身就是键的集合，扫它等于让每个键自己证明自己活着。
 * `.vue` 必须在列 —— 上次事故就是只扫了 `.ts`，模板里的 `i18n.xxx` 全被漏掉。
 */
const CODE_EXTENSIONS = new Set([".ts", ".vue", ".scss", ".css", ".js", ".mjs", ".cjs"])

/**
 * 运行期拼接取键的白名单。
 *
 * 维护约定：
 * - 只放「字面搜索确实查不到、但运行时可达」的键；能用字面量引用的键不许塞进来。
 * - 每条都要写明出处；`file` + `snippet` 会在用例里校验仍然存在，动态取键被删掉后
 *   这里会红，逼着一起收缩白名单（否则死键会被白名单永久掩盖）。
 */
const DYNAMIC_KEY_GROUPS = [
  {
    // 出处：src/features/gitPush/components/RepoCleanPanel/LargeBlobSection.vue:121
    //   const suffix = kind === "local" ? "Local" : kind === "remote" ? "Remote" : "Other"
    //       :129 props.i18n[`repoCleanAnchor${suffix}`]      → 标签
    //       :130 props.i18n[`repoCleanAnchor${suffix}Tip`]   → 悬停提示
    // suffix 只可能是 Local / Remote / Other，构造不出第四种组合（例如 repoCleanAnchorCol）。
    file: "src/features/gitPush/components/RepoCleanPanel/LargeBlobSection.vue",
    snippet: "repoCleanAnchor${suffix}",
    keys: [
      "repoCleanAnchorLocal", // suffix="Local"：本地仓库内大文件的标签
      "repoCleanAnchorLocalTip", // suffix="Local"：本地仓库内大文件的悬停提示
      "repoCleanAnchorRemote", // suffix="Remote"：已在远程的大文件标签
      "repoCleanAnchorRemoteTip", // suffix="Remote"：已在远程的大文件悬停提示
      "repoCleanAnchorOther", // suffix="Other"：无法判定来源的标签
      "repoCleanAnchorOtherTip", // suffix="Other"：无法判定来源的悬停提示
    ],
  },
] as const

/**
 * 存量死键基线（正向豁免）。
 *
 * 为什么需要：插件仓 gitPush 分组里有 64 个键在当前源码中零引用，其中 57 个是桌面端已清理、
 * 插件侧尚未跟上的同一批（`checkingGit` / `repoLinkLabel` / `lineDetail*` …），另 7 个属
 * 插件侧已下线的「自定义 IDE」功能残留（`manageIde` / `exePathExample` …）。
 * 这批应由清理线按正常流程处理，不该让护栏一上来就红。
 *
 * 维护约定：
 * - 基线之外的死键 = **新增**死键，用例会红 —— 那是真有组件删了却没删文案。
 * - 清理线删掉这些键后，本表里的残留无害，顺手收缩即可（刻意不断言它们仍存在，
 *   否则会挡住正常的死键清理）。
 */
const KNOWN_DEAD_KEYS = `
  addedDate analysisLineAdded analysisLineDeleted analysisLineNet
  analysisNoData behindRemote checkingGit confirmDeleteShort
  confirmShort deleteCustomIde deleteCustomIdeMultiConfirm exePathExample
  exePathPlaceholder fetchError fetchSuccess gitRemoteLabel
  gitRepoDetected immediateSaveHint lineDetailAuthorCount lineDetailAuthorEmpty
  lineDetailAuthorTab lineDetailAuthors lineDetailFileTab lineDetailMods
  lineDetailModsCount lineDetailTabsLabel lineStatsAddedHint lineStatsDeletedHint
  lineStatsNetHint lineStatsRun lineStatsShareHint localPathDesc
  localPathHint localPathLabel manageCustomIde manageIde
  missingPlatforms needsPushList noCustomIde noIdeDetected
  noPlatformProjects noRemotes noRepoLinks notGitRepo
  pushAllProjects pushBranchAll pushBranchHead pushingProjects
  recentCommits remoteConfigured remoteCoverageTitle remoteLinkExtraNote
  repoCleanAnchorCol repoLinkHint repoLinkLabel reportAnalyzedFilesTip
  reportIndexStale selectTemplate stageFailed totalProjects
  uncommittedChanges unstageFailed viewDiff visitPlatform
`
  .trim()
  .split(/\s+/)

/**
 * 存量缺键基线（反向豁免）。
 *
 * 现状：gitPush 组件引用了 80 个 `i18n.X`，但插件侧 zh_CN.json 的 gitPush 分组里从来没有这些键
 * （桌面端同一份文案表里是有的，属组件同步过来时文案表没跟上）。它们今天表现为文案/tooltip
 * 静默为空，或由组件里的 `?? key` 兜底。
 *
 * 维护约定：
 * - 基线之外的缺键 = **疑似误删**（或新组件引用了没登记的键），用例会红并点名。
 * - 把这些键补进 zh_CN.json 后，从本表移除即可（残留无害）。
 */
const KNOWN_MISSING_REFS = `
  analysisAuthorRanking analysisExcludeMergesHint analysisHeatViewCalendar analysisHeatViewRhythm
  analysisRankModeAuthor analysisRankModeProject analysisStaleHint analysisTruncatedNote
  cardDataError cardDataErrorHint commitencoding copiedProjectPath
  copyProjectPath copyProjectPathFailed copyProjectPathHint logoutputencoding
  pipelineGraphClearLock pipelineGraphClose pipelineGraphDetailOps pipelineGraphDetailOutput
  pipelineGraphDiagRaw pipelineGraphDiagTitle pipelineGraphDocCmd pipelineGraphDocPitfall
  pipelineGraphFit pipelineGraphHint pipelineGraphLastFailure pipelineGraphLastRun
  pipelineGraphLastStage pipelineGraphLastTotal pipelineGraphMinimap pipelineGraphNoOutput
  pipelineGraphNodeFailed pipelineGraphNodeOps pipelineGraphResetZoom pipelineGraphUnknown
  pipelineGraphZoomIn pipelineGraphZoomOut pipelineTimelineColChange pipelineTimelineColLatest
  pipelineTimelineColPrevious pipelineTimelineColStage pipelineTimelineDeltaBlockTitle pipelineTimelineDeltaGone
  pipelineTimelineDeltaNew pipelineTimelineDeltaTitle pipelineTimelineEmpty pipelineTimelineHint
  pipelineTimelinePlay pipelineTimelineSelect pipelineTimelineShare pipelineTimelineStop
  pipelineTimelineTitle pipelineTimelineTotal reflogEmpty reflogFailed
  reflogHint reflogOpen reflogRestore reflogTitle
  resetBackupHint resetConfirm resetDone resetFailed
  resetHardNoChanges resetHardWarning resetHardWarningMore resetModeHard
  resetModeHardHint resetModeLabel resetModeMixed resetModeMixedHint
  resetModeSoft resetModeSoftHint resetOpen resetTargetLabel
  resetTitle resetUndoAvailable resetUndoFailed undoAction
`
  .trim()
  .split(/\s+/)

interface ZhCnFile {
  gitPush: Record<string, string>
}

const zhCN = JSON.parse(readFileSync(I18N_JSON, "utf8")) as ZhCnFile
const GIT_PUSH_KEYS = Object.keys(zhCN.gitPush)
/** 分片里的 gitPush 组（合并产物的唯一来源；比对见下方「合并文件与分片一致」用例） */
const shardGitPush = (JSON.parse(readFileSync(I18N_SHARD, "utf8")) as ZhCnFile).gitPush

let tokenCache: Set<string> | null = null

/** 递归收集 src/ 下全部源码标识符（键名都是 camelCase 标识符，可直接按集合比对） */
function collectSourceTokens(): Set<string> {
  const tokens = new Set<string>()
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) {
        walk(full)
        continue
      }
      if (!CODE_EXTENSIONS.has(extname(entry.name))) continue
      // 本文件里的白名单/基线字面量不能算「源码引用」，否则基线自己把死键兜活了
      if (resolve(full) === SELF) continue
      const text = readFileSync(full, "utf8")
      for (const match of text.matchAll(/[A-Za-z_$][A-Za-z0-9_$]*/g)) tokens.add(match[0])
    }
  }
  walk(SRC_ROOT)
  return tokens
}

function sourceTokens(): Set<string> {
  tokenCache ??= collectSourceTokens()
  return tokenCache
}

/** 白名单里的全部键（含出处，供失败信息直接指路） */
function whitelistedKeys(): Map<string, string> {
  const map = new Map<string, string>()
  for (const group of DYNAMIC_KEY_GROUPS) {
    for (const key of group.keys) map.set(key, `${group.file} 的 \`${group.snippet}\``)
  }
  return map
}

let refCache: Map<string, string[]> | null = null

/**
 * 收集 gitPush 源码里**字面量**形式的 i18n 取键：`i18n.X`、`props.i18n.X`、`i18n["X"]`、`i18n['X']`。
 *
 * 运行期拼接（`i18n[`repoCleanAnchor${suffix}`]`）不在覆盖范围，那是白名单的职责。
 * 跳过 `.spec.ts`：测试文件常有自造的 i18n 桩对象，引用不代表生产文案表。
 */
function collectI18nRefs(): Map<string, string[]> {
  const refs = new Map<string, string[]>()
  const record = (key: string, site: string): void => {
    const list = refs.get(key)
    if (list) list.push(site)
    else refs.set(key, [site])
  }
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) {
        walk(full)
        continue
      }
      if (!/\.(ts|vue)$/.test(entry.name)) continue
      if (entry.name.endsWith(".spec.ts")) continue
      const rel = join(dir, entry.name).slice(SRC_ROOT.length + 1).replace(/\\/g, "/")
      const lines = readFileSync(full, "utf8").split("\n")
      for (const [index, line] of lines.entries()) {
        for (const match of line.matchAll(/\bi18n\s*\.\s*([A-Za-z_$][A-Za-z0-9_$]*)/g)) {
          record(match[1], `${rel}:${index + 1}`)
        }
        for (const match of line.matchAll(/\bi18n\s*\[\s*["'`]([A-Za-z_$][A-Za-z0-9_$]*)["'`]\s*\]/g)) {
          record(match[1], `${rel}:${index + 1}`)
        }
      }
    }
  }
  walk(GIT_PUSH_SRC)
  return refs
}

function i18nRefs(): Map<string, string[]> {
  refCache ??= collectI18nRefs()
  return refCache
}

describe("i18n 死键护栏（gitPush 分组）", () => {
  it("分组非空且规模合理（分组被改名/清空时，下面的断言不能变成空转）", () => {
    expect(GIT_PUSH_KEYS.length).toBeGreaterThan(1000)
  })

  it("正向：JSON 里的键要么被源码字面引用，要么在动态白名单/存量死键基线里", () => {
    const tokens = sourceTokens()
    const allowed = whitelistedKeys()
    const knownDead = new Set(KNOWN_DEAD_KEYS)
    const dead = GIT_PUSH_KEYS.filter(
      (key) => !tokens.has(key) && !allowed.has(key) && !knownDead.has(key),
    )
    expect(
      dead,
      [
        "以下 gitPush 键既没有字面引用，也不在动态取键白名单/存量死键基线里（新增死键）：",
        ...dead.map((key) => `  - ${key}`),
        "",
        "处理方式：确实没人用 → 从 zh_CN.json 删除；运行期拼接可达 → 加进本文件的 DYNAMIC_KEY_GROUPS 并写清出处。",
      ].join("\n"),
    ).toEqual([])
  })

  it("合并文件必须与分片一致（构建期 merge-i18n 会用分片覆盖产物）", () => {
    const merged = new Set(GIT_PUSH_KEYS)
    const shard = new Set(Object.keys(shardGitPush))
    const onlyMerged = [...merged].filter((key) => !shard.has(key)).sort()
    const onlyShard = [...shard].filter((key) => !merged.has(key)).sort()
    expect(
      { onlyMerged, onlyShard },
      [
        "zh_CN.json 与 src/i18n/zh_CN/gitPush.json 分片的 gitPush 键集合不一致：",
        ...onlyMerged.map((key) => `  - ${key}：只在合并产物里（下次 pnpm dev/build 的 merge-i18n 会把它覆盖掉）`),
        ...onlyShard.map((key) => `  - ${key}：只在分片里（合并产物过期，需要重新合并）`),
        "",
        "处理方式：改分片后跑 `node scripts/merge-i18n.mjs`；不要只手改 zh_CN.json。",
      ].join("\n"),
    ).toEqual({ onlyMerged: [], onlyShard: [] })
  })

  it("反向：源码引用的键必须还在 zh_CN.json 里（这次事故的直接防线）", () => {
    const refs = i18nRefs()
    const knownMissing = new Set(KNOWN_MISSING_REFS)
    const missing = [...refs.keys()]
      .filter((key) => !(key in zhCN.gitPush) && !knownMissing.has(key))
      .sort()
    expect(
      missing,
      [
        "以下 gitPush 键仍被源码引用，但已从 zh_CN.json 的 gitPush 分组里消失（疑似误删）：",
        ...missing.map((key) => `  - ${key}  ←  ${refs.get(key)?.slice(0, 3).join(" , ")}`),
        "",
        "处理方式：从 git 历史恢复该键；若确实要下线该文案，先把上面列出的引用全部删掉。",
      ].join("\n"),
    ).toEqual([])
  })

  it("白名单条目必须是真·动态键：拼接证据仍在源码里", () => {
    for (const group of DYNAMIC_KEY_GROUPS) {
      const text = readFileSync(join(REPO_ROOT, group.file), "utf8")
      expect(
        text,
        `${group.file} 里已找不到拼接表达式 \`${group.snippet}\`：动态取键可能被删了，请同步收缩白名单。`,
      ).toContain(group.snippet)
    }
  })

  it("白名单里的键必须真实存在于 zh_CN.json（防止白名单腐烂）", () => {
    const missing = [...whitelistedKeys().keys()].filter((key) => !(key in zhCN.gitPush))
    expect(
      missing,
      `以下键已在 zh_CN.json 中删除，但仍留在 DYNAMIC_KEY_GROUPS 白名单里：${missing.join("、")}`,
    ).toEqual([])
  })
})
