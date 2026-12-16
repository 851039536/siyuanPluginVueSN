// gitPush 工作区内容搜索（只读）：路径过滤 → 读文本 → 逐行匹配；防抖、并发、取消与结果上限。
//
// 与预览保持同一读取边界：图片按扩展名跳过、二进制按 NUL 嗅探跳过、单文件超过 TEXT_PREVIEW_LIMIT 跳过，
// 这样命中行号一定落在预览能渲染的内容内（点结果才能定位到行）。
import type { Ref } from "vue"
import { ref, watch } from "vue"
import { getNodeFsPathOs } from "@/utils/nodeModules"
import { filterPathsByQuery } from "../utils/fileTree"
import { fmtTemplate } from "../utils/i18nFormat"
import {
  classifyWorkspaceFile,
  isBinaryWorkspaceBuffer,
  resolveWorkspacePath,
  TEXT_PREVIEW_LIMIT,
} from "../utils/workspaceFile"
import {
  collectSearchMatches,
  compileSearchPattern,
  WORKSPACE_SEARCH_MAX_FILES,
  WORKSPACE_SEARCH_MAX_MATCHES,
  WORKSPACE_SEARCH_MAX_MATCHES_PER_FILE,
  type WorkspaceSearchFileResult,
  type WorkspaceSearchOptions,
} from "../utils/workspaceSearch"

/** 输入停顿多久后开始扫描（输入法组字期间不触发，避免每个候选词都开一轮读盘） */
const SEARCH_DEBOUNCE_MS = 250
/** 同时读取的文件数：本地盘并发读能明显缩短无命中查询的耗时，又不至于一次把 IO 打满 */
const READ_CONCURRENCY = 4
/** 进度回写节流（每读多少个文件更新一次 scannedFiles） */
const PROGRESS_STEP = 16

export interface UseWorkspaceSearchOptions {
  i18n: Record<string, any>
  /** 当前设备有效项目路径（空串 = 不可用） */
  projectPath: () => string
  /** 工作区文件相对路径列表（与文件树同源） */
  files: () => readonly string[]
  /** 内容搜索词（不 trim：允许只搜空格） */
  query: () => string
  /** 按路径过滤（大小写不敏感子串，与文件树筛选同口径） */
  pathFilter: () => string
  /** 大小写 / 全词 / 正则开关 */
  options: () => WorkspaceSearchOptions
  /** 是否处在内容搜索模式（离开时取消在飞扫描并清空结果） */
  enabled: () => boolean
  /** 外部刷新序号：列表刷新后即使路径集合没变，磁盘内容也可能已变，需要重扫 */
  reloadKey: () => number
}

export interface UseWorkspaceSearchResult {
  /** 有命中的文件（按路径顺序） */
  results: Ref<WorkspaceSearchFileResult[]>
  /** 汇总命中数 */
  totalMatches: Ref<number>
  /** 已读取的文件数 */
  scannedFiles: Ref<number>
  /** 本轮候选文件数（路径过滤后、去掉图片） */
  candidateFiles: Ref<number>
  /** 跳过的不可搜索文件数（二进制 / 超大 / 读取失败） */
  skippedFiles: Ref<number>
  /** 命中数达到上限或单文件命中被截断（结果不完整） */
  truncated: Ref<boolean>
  /** 候选文件超过扫描上限（只扫了前 N 个） */
  fileCapReached: Ref<boolean>
  scanning: Ref<boolean>
  /** 可直接展示的错误（正则语法错误 / 当前环境不支持文件读取） */
  error: Ref<string>
}

/**
 * 工作区内容搜索状态。输入、选项、路径过滤或文件列表变化会自动重扫（防抖 250ms）；
 * 旧扫描在下一个 await 点发现序号变化后停止，不会覆盖新结果。
 */
export function useWorkspaceSearch(deps: UseWorkspaceSearchOptions): UseWorkspaceSearchResult {
  function tf(key: string, ...args: (string | number)[]): string {
    return fmtTemplate(String(deps.i18n[key] ?? ""), ...args)
  }

  const results = ref<WorkspaceSearchFileResult[]>([])
  const totalMatches = ref(0)
  const scannedFiles = ref(0)
  const candidateFiles = ref(0)
  const skippedFiles = ref(0)
  const truncated = ref(false)
  const fileCapReached = ref(false)
  const scanning = ref(false)
  const error = ref("")

  /** 当前扫描序号；每次取消 / 新扫描都递增，旧扫描只在序号仍相等时写状态 */
  let runId = 0
  let timer: ReturnType<typeof setTimeout> | null = null

  function clearTimer(): void {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
  }

  /** 取消在飞扫描与待触发的防抖任务（不改结果，调用方按场景决定是否清空） */
  function cancel(): void {
    runId += 1
    clearTimer()
    scanning.value = false
  }

  function resetResults(): void {
    results.value = []
    totalMatches.value = 0
    scannedFiles.value = 0
    candidateFiles.value = 0
    skippedFiles.value = 0
    truncated.value = false
    fileCapReached.value = false
    error.value = ""
  }

  async function run(): Promise<void> {
    timer = null
    const my = ++runId
    const projectPath = deps.projectPath()
    const query = deps.query()
    const options = deps.options()
    if (!deps.enabled() || !query || !projectPath) {
      if (my === runId) scanning.value = false
      return
    }

    resetResults()
    scanning.value = true

    const compiled = compileSearchPattern(query, options)
    if (!compiled.ok) {
      error.value = tf("workspaceSearchInvalidRegex", compiled.error)
      scanning.value = false
      return
    }
    const node = getNodeFsPathOs()
    if (!node) {
      error.value = tf("workspaceSearchNoNode")
      scanning.value = false
      return
    }
    const fsp = node.fs.promises

    // 图片按扩展名先排除：它们一定是二进制，省掉一次 stat/read，也不计入「跳过」计数
    const targets = filterPathsByQuery(deps.files(), deps.pathFilter())
      .filter(path => classifyWorkspaceFile(path) !== "image")
    fileCapReached.value = targets.length > WORKSPACE_SEARCH_MAX_FILES
    const files = targets.slice(0, WORKSPACE_SEARCH_MAX_FILES)
    candidateFiles.value = files.length
    const pattern = compiled.pattern

    let nextIndex = 0
    let scanned = 0
    let skipped = 0
    let matchTotal = 0
    let stopped = false
    let hitTruncation = false
    const collected: { index: number, file: WorkspaceSearchFileResult }[] = []

    async function readText(relPath: string): Promise<string | null> {
      const absPath = resolveWorkspacePath(projectPath, relPath)
      if (!absPath) {
        skipped += 1
        return null
      }
      try {
        const stat = await fsp.stat(absPath)
        if (!stat.isFile() || stat.size > TEXT_PREVIEW_LIMIT) {
          skipped += 1
          return null
        }
        const buf = await fsp.readFile(absPath)
        if (buf.length > TEXT_PREVIEW_LIMIT || isBinaryWorkspaceBuffer(buf)) {
          skipped += 1
          return null
        }
        return buf.toString("utf8")
      } catch {
        skipped += 1
        return null
      }
    }

    async function worker(): Promise<void> {
      while (true) {
        if (my !== runId || stopped) return
        const index = nextIndex++
        if (index >= files.length) return
        const relPath = files[index]!
        scanned += 1
        if (scanned % PROGRESS_STEP === 0) scannedFiles.value = scanned

        const content = await readText(relPath)
        if (my !== runId || stopped) return
        if (content === null) continue

        const outcome = collectSearchMatches(
          content,
          pattern,
          { wholeWord: options.wholeWord },
          WORKSPACE_SEARCH_MAX_MATCHES_PER_FILE,
        )
        if (outcome.truncated) hitTruncation = true
        if (outcome.matches.length === 0) continue

        const remaining = WORKSPACE_SEARCH_MAX_MATCHES - matchTotal
        if (remaining <= 0) {
          stopped = true
          return
        }
        const accepted = outcome.matches.slice(0, remaining)
        matchTotal += accepted.length
        collected.push({ index, file: { path: relPath, matches: accepted } })
        totalMatches.value = matchTotal
        if (accepted.length < outcome.matches.length || matchTotal >= WORKSPACE_SEARCH_MAX_MATCHES) {
          hitTruncation = true
          if (matchTotal >= WORKSPACE_SEARCH_MAX_MATCHES) stopped = true
        }
      }
    }

    const workerCount = Math.min(READ_CONCURRENCY, files.length)
    await Promise.all(Array.from({ length: workerCount }, () => worker()))
    if (my !== runId) return

    collected.sort((a, b) => a.index - b.index)
    results.value = collected.map(item => item.file)
    scannedFiles.value = scanned
    skippedFiles.value = skipped
    truncated.value = hitTruncation
    scanning.value = false
  }

  watch(
    () => {
      const options = deps.options()
      return [
        deps.projectPath(),
        deps.enabled(),
        deps.query(),
        deps.pathFilter(),
        options.caseSensitive,
        options.wholeWord,
        options.regex,
        deps.files(),
        deps.reloadKey(),
      ] as const
    },
    ([projectPath, enabled, query]) => {
      cancel()
      resetResults()
      if (!enabled || !query || !projectPath) return
      scanning.value = true
      timer = setTimeout(() => { void run() }, SEARCH_DEBOUNCE_MS)
    },
    { immediate: true },
  )

  return {
    results,
    totalMatches,
    scannedFiles,
    candidateFiles,
    skippedFiles,
    truncated,
    fileCapReached,
    scanning,
    error,
  }
}
