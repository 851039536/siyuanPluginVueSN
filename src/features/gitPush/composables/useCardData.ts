// gitPush 项目卡片 Tab 数据自包含（log/branches/stash/tags/冲突/diff/md 卡内经 manager 直取，
// 父层操作经调度器脏标记通知重载；同名查询经调度器单飞去重）
//
// 卡片态按「项目 id + 主路径」缓存在模块级 Map 中：切换分类 / 智能视图会让卡片卸载，
// 复用时直接命中缓存（数据、在途查询与失败冷却全部保留），避免每次回到原分类
// 都重跑 4~5 次 git。LRU 上限防止已删项目条目常驻。
import type { Ref } from "vue"
import type {
  BranchInfo,
  CommitLogEntry,
  CommitStat,
  ConflictFile,
  DiffStatus,
  GitProject,
  StashEntry,
  TagInfo,
} from "../types"
import type { CardTabId } from "../types/cardTab"
import type { MdFileEntry, RequiredRootDoc } from "./useMarkdownFiles"
import {
  computed,
  inject,
  onMounted,
  ref,
  watch,
} from "vue"
import { CARD_SERVICES_KEY } from "../types"
import type { DiffMeasure } from "../utils"
import { getErrorMessage } from "@/utils/stringUtils"
import {
  createSemaphore,
  diffCacheKey,
  getProjectRemoteNames,
  loadLatestAtVersion,
  measureDiffText,
  pruneRecordCache,
  resolveValidPath,
} from "../utils"
import { getMissingRootDocs, scanMarkdownFiles } from "./useMarkdownFiles"

/** Tag→commit 映射拉取上限（防异常大仓库失控） */
const TAG_COMMIT_MAP_LIMIT = 500

/**
 * 单文件 diff 并发上限。
 * 变更集取数失败后会退化为逐文件加载，若不限流，20 个可见文件会同时 spawn，
 * 挤占 status / commit 等常规命令的并发槽位。
 */
const DIFF_LOAD_CONCURRENCY = 3

/** 跨卡片共享：弹窗同一时刻只会打开一个，全局 3 路足够 */
const diffLoadSemaphore = createSemaphore(DIFF_LOAD_CONCURRENCY)

/** 单文件差异缓存条目上限（两范围 + 多档上下文，30 条在几十个文件时会互相挤出） */
const FILE_DIFF_CACHE_LIMIT = 60

/**
 * 提交行数按需取数的并发上限。
 * 单条 `git show --shortstat` 是本地命令，但仍是完整子进程；悬停扫过列表时若不限流，
 * 会挤占 status / commit 的本地池槽位。全局 2 路足够（同一时刻只悬停一行）。
 */
const commitStatSemaphore = createSemaphore(2)

/** 单卡提交行数缓存条目上限（按提交 hash 计；超出后淘汰最久未访问的条目） */
const COMMIT_STAT_CACHE_LIMIT = 200

/** 提交行数取数状态（loading 期间气泡显示「读取中」，error 允许下次悬停重试） */
export type CommitStatLoadStatus = "loading" | "error"

/**
 * 卡片态缓存上限（按项目数计；超出后淘汰最久未访问的条目）。
 *
 * ⚠️ 这个上限必须大于「一屏挂载的卡片数」：详细模式下**每张卡挂载都会建一条 state**
 * （哪怕用户从没点开过），旧值 32 在 60+ 个项目的列表里，第 33 张卡挂载时就把前 32 张
 * 真正加载过详情（log/branches/stash/tags）的条目全淘汰了 —— 表现为「切回收藏，
 * 每张卡又把 git 内容拉了一遍」。淘汰策略见 acquireState：空壳优先出局。
 */
const CARD_STATE_LIMIT = 64

/** 卡片自持数据 + 一次性查询标志（单个项目的全部可变状态） */
interface CardDataState {
  /** 当前项目访问器（重挂载时更新，保证多设备路径按最新项目对象解析） */
  project: () => GitProject
  projectId: string
  branches: Ref<BranchInfo[]>
  logEntries: Ref<CommitLogEntry[]>
  logLoading: Ref<boolean>
  /**
   * 单条提交的变更规模缓存（完整 hash → 统计；null = 已取但该提交没有单提交改动量，
   * 即 merge / 空改动提交）。用「逐键响应式记录」而不是整张 Map 替换，悬停一行只让
   * 读过该键的那一行重渲染（本列表最多挂 500 行）。
   */
  commitStats: Ref<Record<string, CommitStat | null>>
  /** 提交行数取数状态（与 commitStats 同键；取到结果后删除该键） */
  commitStatStatus: Ref<Record<string, CommitStatLoadStatus>>
  /** 在飞去重表（同 hash 并发悬停只发一次 git） */
  commitStatInflight: Map<string, Promise<void>>
  /** 提交行数缓存的代数（脏域清空时递增：清空前发起的取数不得写回新历史） */
  commitStatEpoch: number
  stashList: Ref<StashEntry[]>
  tags: Ref<TagInfo[]>
  tagsLoading: Ref<boolean>
  tagCommitMap: Ref<Map<string, string[]>>
  remoteTags: Ref<Map<string, string[]>>
  conflicts: Ref<ConflictFile[]>
  fileDiffs: Ref<Record<string, string>>
  diffLoading: Ref<Record<string, boolean>>
  /** 单文件取数状态（与 fileDiffs 同键；二进制 / 超限 / 失败与无差异区分） */
  diffStatus: Ref<Record<string, DiffStatus>>
  mdFiles: Ref<MdFileEntry[]>
  /** Markdown 根目录扫描状态；只有确认成功时才允许展示「缺失」 */
  mdScanState: Ref<"pending" | "ready" | "unavailable">
  /** logLoading 引用计数（详情首载与手动刷新可能并发） */
  logLoadingRefCount: number
  /** 日志请求序号守卫（陈旧响应丢弃） */
  logRequestSeq: number
  /**
   * 其余数据域的请求序号守卫（与 logRequestSeq 同范式，按查询种类分开记账）：
   * force 穿透后新旧两笔可并存（调度器只守卫新鲜度时间戳、不守卫卡片赋值），
   * 无此守卫时旧结果后到会把 force 新结果盖回——表现为写操作后卡片数据回退到写前状态。
   */
  loadSeq: Partial<Record<"branches" | "stash" | "tags" | "remoteTags" | "conflicts", number>>
  detailsLoaded: boolean
  detailsPromise: Promise<void> | null
  detailsFailures: number
  detailsCooldownUntil: number
  /**
   * 详情读取失败的错误信息（空串 = 正常）。
   *
   * 为什么需要：manager 的只读方法（log/branches/stash/tags/conflicts）现在「失败即抛出」，
   * 卡片必须把「读不到」与「确实为空」分开呈现 —— 仓库被删除/改名/权限失效时显示
   * 「暂无提交记录」等于骗人，而且会把详情标记成已加载、此后再不重试。
   */
  detailsError: Ref<string>
  remoteTagsRequested: boolean
  /** 差异缓存的在飞去重表与版本记录 */
  diffInflight: Map<string, { seq: number, promise: Promise<unknown> }>
  diffSeq: Record<string, number>
  diffMeta: Record<string, number>
  /** 单文件补丁的摘要（统计/阈值/二进制），随补丁落表时一次算好 */
  diffMeasures: Ref<Record<string, DiffMeasure>>
}

/** 项目 id + 主路径 → 卡片态（路径变更视为另一个项目，避免复用旧仓库数据） */
const cardStates = new Map<string, CardDataState>()

/** 卡片上次激活的 Tab（会话级记忆；切分类 / 切视图后恢复） */
const cardTabs = new Map<string, CardTabId>()

/** 读取项目上次激活的 Tab（未记录时默认工作区） */
export function getCardTab(projectId: string): CardTabId {
  return cardTabs.get(projectId) ?? "worktree"
}

/** 记录项目当前 Tab（供下次挂载恢复） */
export function rememberCardTab(projectId: string, tab: CardTabId): void {
  cardTabs.set(projectId, tab)
}

/** 构造一个空的卡片态 */
function createState(project: () => GitProject): CardDataState {
  const p = project()
  return {
    project,
    projectId: p.id,
    branches: ref<BranchInfo[]>([]),
    logEntries: ref<CommitLogEntry[]>([]),
    logLoading: ref(false),
    commitStats: ref<Record<string, CommitStat | null>>({}),
    commitStatStatus: ref<Record<string, CommitStatLoadStatus>>({}),
    commitStatInflight: new Map<string, Promise<void>>(),
    commitStatEpoch: 0,
    stashList: ref<StashEntry[]>([]),
    tags: ref<TagInfo[]>([]),
    tagsLoading: ref(false),
    tagCommitMap: ref<Map<string, string[]>>(new Map()),
    remoteTags: ref<Map<string, string[]>>(new Map()),
    conflicts: ref<ConflictFile[]>([]),
    fileDiffs: ref<Record<string, string>>({}),
    diffLoading: ref<Record<string, boolean>>({}),
    diffStatus: ref<Record<string, DiffStatus>>({}),
    mdFiles: ref<MdFileEntry[]>([]),
    mdScanState: ref<"pending" | "ready" | "unavailable">("pending"),
    logLoadingRefCount: 0,
    logRequestSeq: 0,
    loadSeq: {},
    detailsLoaded: false,
    detailsPromise: null,
    detailsFailures: 0,
    detailsCooldownUntil: 0,
    detailsError: ref(""),
    remoteTagsRequested: false,
    diffInflight: new Map<string, { seq: number, promise: Promise<unknown> }>(),
    diffSeq: {},
    diffMeta: {},
    diffMeasures: ref<Record<string, DiffMeasure>>({}),
  }
}

/** 取缓存态（命中即刷新 LRU 次序并更新项目访问器；未命中则新建并按上限淘汰最旧） */
function acquireState(project: () => GitProject): CardDataState {
  const p = project()
  const key = `${p.id}::${p.path}`
  const cached = cardStates.get(key)
  if (cached) {
    cardStates.delete(key)
    cardStates.set(key, cached)
    cached.project = project
    return cached
  }
  const state = createState(project)
  cardStates.set(key, state)
  pruneStates(key)
  return state
}

/**
 * 按上限淘汰，**空壳优先**。
 *
 * 详细模式下每张卡挂载即建一条 state，所以「插入序淘汰」会先把真正加载过详情的老条目挤掉，
 * 缓存命中率反而更低（切一次视图，原来的 log/branches/stash/tags 全部作废）。
 * 这里先清 `detailsLoaded === false` 的空壳，只有在全部条目都加载过详情时才按插入序淘汰。
 *
 * @param keepKey 本次正在使用的条目，永不淘汰（否则刚建就被删，且后续写入全部丢失）
 */
function pruneStates(keepKey: string): void {
  while (cardStates.size > CARD_STATE_LIMIT) {
    let victim: string | undefined
    for (const [k, v] of cardStates) {
      if (k !== keepKey && !v.detailsLoaded) {
        victim = k
        break
      }
    }
    if (victim === undefined) {
      for (const k of cardStates.keys()) {
        if (k !== keepKey) {
          victim = k
          break
        }
      }
    }
    if (victim === undefined) break
    cardStates.delete(victim)
  }
}

export function useCardData(project: () => GitProject) {
  const services = inject(CARD_SERVICES_KEY)!
  const {
    manager,
    scheduler,
  } = services
  const state = acquireState(project)

  /**
   * 工作区「查过一次」的代数（调度器持有，只增不减），作为 diff 缓存的唯一失效判据，
   * 同时下发给审阅流弹窗，让它在文件清单没变时也能发现「内容变了」。
   *
   * 为什么直接读调度器而不是在本层累加：本地计数器靠 watch 推进，卡片卸载期间
   * （切分类 / 切视图）发生的查询数不到；重挂载后本地值仍停在卸载前，单文件 diff
   * 会把那次查询之前的内容当成本轮结果继续复用。直接读全局代数天然覆盖这段空窗。
   *
   * ⚠️ 不能用 `watch(workingTrees[id])` 的引用代替：值未变时调度器不替换对象（P1-5），
   *   而用户把同一个已修改文件再改一次时快照完全相同、diff 内容却已变化。
   */
  const treeVersion = computed(() => scheduler.workingTreeEpoch.value[state.projectId] ?? 0)

  /** 当前项目有效路径（多设备路径解析，实时求值不缓存） */
  const path = () => resolveValidPath(state.project())

  /**
   * 重扫项目根目录的 Markdown 清单。
   * 扫描失败时清掉旧徽章并记为不可用 —— 空清单只有在扫描成功时才等于「确实没有文档」。
   */
  function refreshMarkdownFiles() {
    const result = scanMarkdownFiles(path())
    if (result.ok) {
      state.mdFiles.value = result.entries
      state.mdScanState.value = "ready"
    } else {
      state.mdFiles.value = []
      state.mdScanState.value = "unavailable"
    }
  }

  /** 当前项目根目录缺少的必需文档（扫描未完成或不可读时不作缺失判断） */
  const missingRootDocs = computed<RequiredRootDoc[]>(() => (
    state.mdScanState.value === "ready" ? getMissingRootDocs(state.mdFiles.value) : []
  ))

  /** 卡片自持数据域的统一单飞入口（force 时绕过在飞查询，用于写操作后的强制重载） */
  function runQuery<T>(kind: "branches" | "stash" | "tags" | "remoteTags" | "conflicts", load: () => Promise<T>, force = false) {
    return scheduler.run(state.projectId, kind, load, force ? { force: true } : undefined)
  }

  async function loadBranches(force = false) {
    const seq = (state.loadSeq.branches = (state.loadSeq.branches ?? 0) + 1)
    const result = await runQuery("branches", () => manager.getBranches(path()), force)
    if (seq !== state.loadSeq.branches) return
    state.branches.value = result
  }

  /**
   * 加载提交日志并同步项目最近活动时间。
   *
   * 条数固定 "all"（manager 侧按 COMMIT_LOG_ALL_LIMIT 封顶）：原「按用户所选条数抓取」
   * 已随条数下拉一并移除，这里不再有 count 参数，也就没有「换条数绕过单飞、并发多笔后互相覆盖」的问题；
   * 请求序号守卫仍保留 —— 手动刷新与详情首载可能并发，陈旧响应不能覆盖新结果。
   */
  async function loadLog(force = false) {
    const seq = ++state.logRequestSeq
    const entries = await scheduler.run(
      state.projectId,
      "log",
      () => manager.getCommitLog(path(), "all"),
      force ? { force: true } : undefined,
    )
    // 仅最后一次发起的请求可写入（陈旧响应直接丢弃）
    if (seq !== state.logRequestSeq) return
    state.logEntries.value = entries
    const latest = entries[0]?.date
    // 最近活动时间是纯展示用的副产物（时间未变时上层直接早退），不值得让详情加载等一次磁盘写：
    // 原实现 await 在这里，磁盘慢时表现为「详情加载慢半拍」。
    if (latest) void services.recordCommitActivity(state.projectId, latest).catch(() => {})
  }

  /**
   * 取单条提交的变更规模（LOG Tab 行悬停按需取）。
   *
   * 为什么按需：批量 `--shortstat` 要为每条提交算一次 diff（本仓库 209 条实测 2.7s），
   * 而且只覆盖最近 500 条；改成「悬停哪条取哪条」后打开日志页签零固定开销，历史深处的
   * 提交也能看到行数。代价是一次悬停一次 git（热态约 260ms），用三种手段压住：
   * ① UI 侧 180ms 悬停延迟（扫过列表不触发）；② 同 hash 单飞；③ 结果缓存。
   *
   * 失败写 error 状态（不写负缓存）：气泡据此显示「读取失败」，下次悬停自动重试。
   */
  async function ensureCommitStat(hash: string) {
    if (!hash) return
    // 已缓存（含 null）或已在飞：直接返回，重复悬停不再发 git
    if (hash in state.commitStats.value || state.commitStatInflight.has(hash)) return
    // 代数快照：清空前发起的取数属于旧历史（hash 已失效），完成后不得写回新缓存
    const epoch = state.commitStatEpoch
    const exec = (async () => {
      const release = await commitStatSemaphore.acquire()
      try {
        const stat = await manager.getCommitShortStat(path(), hash)
        if (epoch !== state.commitStatEpoch) return
        state.commitStats.value[hash] = stat
        delete state.commitStatStatus.value[hash]
        pruneRecordCache(state.commitStats.value, COMMIT_STAT_CACHE_LIMIT)
        // 状态表同样封顶：错误状态不写负缓存，条目只随悬停过的 hash 增长，超限后淘汰最早的
        // （被淘汰的只是「读取失败」提示，下次悬停会重试，不会丢已取到的统计）
        pruneRecordCache(state.commitStatStatus.value, COMMIT_STAT_CACHE_LIMIT)
      } catch {
        if (epoch !== state.commitStatEpoch) return
        // 不写 commitStats：保持「未加载」，下次悬停重新取
        state.commitStatStatus.value[hash] = "error"
      } finally {
        release()
        state.commitStatInflight.delete(hash)
      }
    })()
    state.commitStatInflight.set(hash, exec)
    state.commitStatStatus.value[hash] = "loading"
    return exec
  }

  /** 已缓存的提交行数（undefined = 还没取过；null = 已取但该提交没有单提交改动量） */
  function commitStatOf(hash: string): CommitStat | null | undefined {
    return state.commitStats.value[hash]
  }

  /** 提交行数取数状态（取到结果后无值） */
  function commitStatStatusOf(hash: string): CommitStatLoadStatus | undefined {
    return state.commitStatStatus.value[hash]
  }

  /** 清空提交行数缓存（日志失效/写操作后调用：hash 变了或工作区已改写） */
  function clearCommitStats() {
    state.commitStatEpoch++
    state.commitStats.value = {}
    state.commitStatStatus.value = {}
    state.commitStatInflight.clear()
  }

  async function loadStash(force = false) {
    const seq = (state.loadSeq.stash = (state.loadSeq.stash ?? 0) + 1)
    const result = await runQuery("stash", () => manager.stashList(path()), force)
    if (seq !== state.loadSeq.stash) return
    state.stashList.value = result
  }

  async function loadTags(force = false) {
    const seq = (state.loadSeq.tags = (state.loadSeq.tags ?? 0) + 1)
    // 一次拉取足够多的 Tag：前 10 条供 TagPanel 展示（保持原 limit 10 行为），全量构建 hash → Tag 名映射供 LOG Tab 使用
    const all = await runQuery("tags", () => manager.getTags(path(), TAG_COMMIT_MAP_LIMIT), force)
    // tags 与 tagCommitMap 必须同属一笔请求：序号不符整笔丢弃，避免列表与映射跨代混搭
    if (seq !== state.loadSeq.tags) return
    state.tags.value = all.slice(0, 10)
    const map = new Map<string, string[]>()
    for (const t of all) {
      if (!t.hash) continue
      const names = map.get(t.hash)
      if (names) names.push(t.name)
      else map.set(t.hash, [t.name])
    }
    state.tagCommitMap.value = map
  }

  /** 后台拉取各远程已有的 Tag 名列表（ls-remote 网络命令并行执行，失败远程静默跳过，不阻塞 UI） */
  async function loadRemoteTags(force = false) {
    // 与其它域同一守卫：force 重取与在途旧查并存时，旧结果后到不得覆盖新结果
    const seq = (state.loadSeq.remoteTags = (state.loadSeq.remoteTags ?? 0) + 1)
    const names = getProjectRemoteNames(state.project()).map((r) => r.name)
    if (names.length === 0) {
      state.remoteTags.value = new Map()
      return
    }
    const results = await runQuery("remoteTags", async () =>
      Promise.all(names.map(async (name) => {
        try {
          return [name, await manager.getRemoteTags(path(), name)] as const
        } catch {
          // 单远程拉取失败（网络/超时）不记录，UI 不显示该远程的推送状态，避免误标"未推送"
          return null
        }
      })), force)
    if (seq !== state.loadSeq.remoteTags) return
    const map = new Map<string, string[]>()
    for (const r of results) {
      if (r) map.set(r[0], r[1])
    }
    state.remoteTags.value = map
  }

  async function loadConflicts(force = false) {
    const seq = (state.loadSeq.conflicts = (state.loadSeq.conflicts ?? 0) + 1)
    const result = await runQuery("conflicts", () => manager.getConflictFiles(path()), force)
    if (seq !== state.loadSeq.conflicts) return
    state.conflicts.value = result
  }

  // ── 懒加载与手动刷新入口 ──

  /**
   * logLoading 用引用计数而非布尔：详情首载与手动刷新/切换条数可能并发，
   *  布尔会被先完成的那笔翻回 false，导致仍在飞的查询对应的转圈提前消失
   *  （与 stashLoading / gitOpLoading 的引用计数范式一致）
   */

  /** 进入一笔日志查询（返回退出函数，保证异常路径也能正确减计数） */
  function beginLogLoading(): () => void {
    state.logLoadingRefCount++
    state.logLoading.value = true
    let ended = false
    return () => {
      if (ended) return
      ended = true
      // 不再用 Math.max(0, …) 夹取：那会掩盖 enter/exit 配对错误（重复调用退出函数会
      // 让计数变负却静默归零）。上方 ended 守卫已保证每个闭包至多减一次，
      // 若仍出现负数即为真实缺陷，应在开发期暴露而非被夹掉。
      state.logLoadingRefCount--
      state.logLoading.value = state.logLoadingRefCount > 0
    }
  }

  /**
   * 首次点卡片 / 切 Tab 时懒加载详情。
   *  实例级标记 + 在途 Promise 双守卫：原实现「await 之后才置标记」使并发两次调用都能穿过守卫而重复发 git。
   *  失败重试退避：全失败（如仓库被删）时若每次点击都重跑整组查询，会放大成「点一下 = 7~10 个 git」；
   *  这里记录失败次数，2 次后进入 30s 冷却，冷却期内直接返回，避免错误路径被反复触发。
   */
  async function ensureDetailsLoaded(): Promise<void> {
    if (state.detailsLoaded) return
    if (state.detailsPromise) return state.detailsPromise
    if (Date.now() < state.detailsCooldownUntil) return
    const endLoading = beginLogLoading()
    const promise = (async () => {
      try {
        // 首载并发收敛：同步等待的只有「首屏可见」的 4 项。
        // 原实现把 loadConflicts 也并入同一 Promise.all，单卡片首开即 5 路 git 子进程，
        // 而 GitExecutor 的本地池上限默认 3（gitMaxConcurrent），超出部分排队 ——
        // 多卡片工作区下会把共享池占满，拖慢其他卡片与本卡片后续操作。
        await Promise.all([loadLog(), loadBranches(), loadStash(), loadTags()])
        state.detailsLoaded = true
        state.detailsFailures = 0
        state.detailsError.value = ""
        // conflicts 改为后台异步补齐（不阻塞详情展示，语义不变）：
        // 若项目在打开面板前即处于冲突合并态，仅靠 dirty 信号（resolve/abort 触发）
        // 永远拉不到，故仍必须在首载时发起，只是不再占用首屏等待窗口。
        void loadConflicts().catch(() => {})
        // ⚠️ 远程 Tag 状态（每远程 1 次网络 ls-remote）与提交变更行数不再在首载时发起：
        //    前者只被 TAG 面板消费（改由面板首次可见时懒加载 ensureRemoteTags），
        //    后者已改为 LOG 行悬停时按单条提交现取（ensureCommitStat，见该函数注释）。
      } catch (e: unknown) {
        // 加载失败不标记为已加载，允许重试；但连续失败后进入冷却，避免错误路径被反复触发。
        // 错误信息落进 detailsError：卡片据此显示错误态，而不是把「读不到」显示成「没有」。
        state.detailsError.value = getErrorMessage(e) || String(e)
        state.detailsFailures++
        if (state.detailsFailures >= 2) state.detailsCooldownUntil = Date.now() + 30_000
      } finally {
        endLoading()
        state.detailsPromise = null
      }
    })()
    state.detailsPromise = promise
    return promise
  }

  /** TAG 面板首次可见时懒加载远程 Tag 状态（网络 ls-remote，失败静默；失败后允许下次切换重试） */
  function ensureRemoteTags(): void {
    if (state.remoteTagsRequested) return
    state.remoteTagsRequested = true
    loadRemoteTags().catch(() => {
      // 失败回退标记：下次切到 TAG 面板可再试一次，避免一次网络抖动后永久无远程状态
      state.remoteTagsRequested = false
    })
  }

  /**
   * LOG Tab 手动刷新 / 父层写操作后重载：一律强制重取（均为「数据已变」场景）。
   *  行数统计是悬停按需取的（见 ensureCommitStat），不在这里预热。
   */
  async function reloadLog() {
    const endLoading = beginLogLoading()
    try {
      await loadLog(true)
      // 手动刷新成功即认为仓库可读：清掉上一次的错误态
      state.detailsError.value = ""
      state.detailsFailures = 0
    } catch (e: unknown) {
      // 手动刷新失败必须**可见**（不静默降级）：用户主动点了刷新，还显示空列表会被当成「真的没有提交」。
      // 不计入 detailsFailures / 不触发冷却 —— 这是用户显式动作，重试由他自己决定。
      state.detailsError.value = getErrorMessage(e) || String(e)
    } finally {
      endLoading()
    }
  }

  /** TAG Tab 手动刷新（强制重取） */
  async function refreshTags() {
    state.tagsLoading.value = true
    try {
      await loadTags(true)
      // 远程 Tag 状态若已在 TAG 面板加载过，跟随刷新（否则等面板打开再懒加载）
      if (state.remoteTagsRequested) await loadRemoteTags(true).catch(() => {})
    } catch (e: unknown) {
      // 与 reloadLog 同口径：手动刷新失败写错误态，不向模板抛未处理的 Promise 拒绝
      state.detailsError.value = getErrorMessage(e) || String(e)
    } finally {
      state.tagsLoading.value = false
    }
  }

  // ── 文件差异缓存（版本化：工作区每次刷新递增版本，取数时记录版本，版本不符即过期）──
  // 过期条目不删除：打开中的弹窗不会因后台刷新闪空态，仅下次非 force 读取时视为未命中重新取。
  /**
   * 查看文件差异（卡内版）。默认 force=false：
   * - 缓存命中且版本未过期 → 直接返回（来回导航 / 重开弹窗 / 切 scope 命中预取缓存 = 0 git 进程）；
   * - 单飞：同 (文件, 范围) 在飞时共享同一 Promise，不重复 spawn git diff；
   * - force=true 绕过前两者（语义对齐 scheduler.run 的 force）：用于「内容必然已变」的写后路径
   *   （弹窗内暂存切换、暂存状态翻转后的重载）。
   * ⚠️ status 为可选提示（FileChange.status 透传）：untracked 命中 manager 层单进程快速路径（3 → 1）。
   * ⚠️ context 为展开折叠条时的上下文行数（0 = git 默认 3 行）；不同档位走不同缓存键，互不覆盖。
   */
  async function loadDiff(file: string, staged: boolean, opts?: { force?: boolean, status?: string, context?: number }) {
    const key = diffCacheKey(file, staged, opts?.context ?? 0)
    if (!opts?.force && key in state.fileDiffs.value && state.diffMeta[key] === treeVersion.value) return
    // 非强制调用可复用正在收敛到最新版本的请求；force 必须另起代次，
    // 否则写后刷新会接到写前发出的旧请求，旧结果落表后再也没有触发点纠正它。
    const inflight = state.diffInflight.get(key)
    if (!opts?.force && inflight) return inflight.promise
    const seq = (state.diffSeq[key] ?? 0) + 1
    state.diffSeq[key] = seq
    const isCurrent = () => state.diffSeq[key] === seq
    const exec = (async () => {
      const release = await diffLoadSemaphore.acquire()
      try {
        // 排队等并发槽位期间若已被 force 新请求取代，就不必再发放一次取数。
        if (!isCurrent()) return
        // 取数期间版本前进就按新版本再取；返回时一定与当前工作区代数一致，
        // 不再出现「旧快照写回后没人再刷新」的缺口。
        let attempt = 0
        const done = await loadLatestAtVersion({
          getVersion: () => treeVersion.value,
          isCurrent,
          load: async () => {
            try {
              // status 只是取数快路径的提示（如未跟踪走 --no-index）。版本前进后文件可能已
              // 被暂存，旧提示会走错分支；重试时一律退回不依赖状态的普通 diff。
              const statusHint = attempt++ === 0 ? opts?.status : undefined
              return await manager.getFileDiffResult(path(), file, staged, statusHint, opts?.context ?? 0)
            } catch {
              return {
                status: "error" as const,
                text: "",
              }
            }
          },
        })
        if (!done || !isCurrent()) return
        const result = done.value
        // 失败不写 fileDiffs / diffMeta：写空串会让 ensureMissingDiffs 误以为已加载而永不重试，
        // 只在状态表留 error，由视图层提供「重试」；下次打开也会因未命中自动重取。
        if (result.status === "error") {
          delete state.fileDiffs.value[key]
          state.diffStatus.value[key] = "error"
          delete state.diffMeta[key]
          delete state.diffMeasures.value[key]
          return
        }
        state.fileDiffs.value[key] = result.text
        state.diffStatus.value[key] = result.status
        state.diffMeta[key] = done.version
        state.diffMeasures.value[key] = measureDiffText(result.text)
        pruneRecordCache(state.fileDiffs.value, FILE_DIFF_CACHE_LIMIT)
        // 与 fileDiffs 同步淘汰：prune 删掉的键不再保留版本/状态/摘要记录
        for (const k of Object.keys(state.diffMeta)) {
          if (!(k in state.fileDiffs.value)) delete state.diffMeta[k]
        }
        for (const k of Object.keys(state.diffStatus.value)) {
          if (!(k in state.fileDiffs.value)) delete state.diffStatus.value[k]
        }
        for (const k of Object.keys(state.diffMeasures.value)) {
          if (!(k in state.fileDiffs.value)) delete state.diffMeasures.value[k]
        }
      } catch {
        if (!isCurrent()) return
        // 编程错误（取数层已把 git 失败状态化）：同样不写缓存，保留可重试的 error 状态
        delete state.fileDiffs.value[key]
        state.diffStatus.value[key] = "error"
        delete state.diffMeta[key]
        delete state.diffMeasures.value[key]
      } finally {
        release()
        if (isCurrent()) {
          delete state.diffLoading.value[key]
          if (state.diffInflight.get(key)?.seq === seq) state.diffInflight.delete(key)
        }
      }
    })()
    // 创建与登记之间是同步段（首个 await 前不可能有别的调用方插进来），登记必然先于任何并发清理
    state.diffInflight.set(key, {
      seq,
      promise: exec,
    })
    state.diffLoading.value[key] = true
    return exec
  }

  // ── 变更集补丁缓存（审阅流首屏：一次 git diff 覆盖全部 tracked 文件）──
  /**
   * 按范围缓存 `{ at: 取数时的树版本, diffs }`；树刷新后版本不符即失效。
   * `diffs` 为 `null` 表示上次取数失败（超 maxBuffer / git 报错），与「空变更集」区分，
   * 视图层据此给出「已改为逐个加载」的提示。
   */
  const changesetCache: Record<"s" | "u", { at: number, diffs: Record<string, string> | null } | null> = {
    s: null,
    u: null,
  }
  /** 同范围在途请求（打开弹窗时连点两次不重复 spawn；force 另起代次） */
  const changesetInflight = new Map<"s" | "u", { seq: number, promise: Promise<Record<string, string> | null | undefined> }>()
  const changesetSeq: Record<"s" | "u", number> = {
    s: 0,
    u: 0,
  }

  /**
   * 取整个变更集的补丁并按文件切分（审阅流用）。
   * 结果单独缓存，不写入单文件 `fileDiffs`：后者有 30 条上限的裁剪，
   * 把上百个文件的补丁灌进去只会互相挤出，反而让未跟踪文件的缓存反复失效。
   * 未跟踪文件不在 `git diff` 输出中（结果里没有该路径），由视图层回退 loadDiff 逐个取。
   *
   * 返回 `null` = 取数失败（已缓存，同一树版本内不重试）；返回空对象 = 确实没有改动；
   * 返回 `undefined` = 本次请求已被更新的代次取代，调用方不得再改视图状态。
   */
  async function loadChangeset(
    staged: boolean,
    opts?: { force?: boolean },
  ): Promise<Record<string, string> | null | undefined> {
    const scope = staged ? "s" : "u"
    const cached = changesetCache[scope]
    if (!opts?.force && cached && cached.at === treeVersion.value) return cached.diffs
    const inflight = changesetInflight.get(scope)
    if (!opts?.force && inflight) return inflight.promise
    const seq = changesetSeq[scope] + 1
    changesetSeq[scope] = seq
    const isCurrent = () => changesetSeq[scope] === seq
    const exec = (async () => {
      try {
        const done = await loadLatestAtVersion({
          getVersion: () => treeVersion.value,
          isCurrent,
          load: () => manager.getChangesetDiff(path(), staged),
        })
        if (!done) return undefined
        if (!isCurrent()) return undefined
        changesetCache[scope] = {
          at: done.version,
          diffs: done.value,
        }
        return done.value
      } catch {
        if (!isCurrent()) return undefined
        changesetCache[scope] = {
          at: treeVersion.value,
          diffs: null,
        }
        return null
      } finally {
        if (changesetInflight.get(scope)?.seq === seq) changesetInflight.delete(scope)
      }
    })()
    changesetInflight.set(scope, {
      seq,
      promise: exec,
    })
    return exec
  }

  /** 单文件补丁缓存是否与当前工作区代数一致（调用方仍需确认键存在于 fileDiffs） */
  function isDiffFresh(key: string): boolean {
    return state.diffMeta[key] === treeVersion.value
  }

  // ── 父层脏标记响应（提交/stash/tag/冲突/批量刷新完成后按域重载）──
  /**
   * 消费本项目脏域并重载对应数据（幂等：无脏域则无操作）。
   *  一律 force：脏标记语义是「数据已变，必须重取」，复用在飞旧查询会把变更前的数据写回（脏标记失效）
   */
  function applyDirty() {
    // 首次详情加载在飞时收到脏信号：等它收尾后再消费重载，避免首载取到写前快照后漏刷新
    if (state.detailsPromise && !state.detailsLoaded) {
      void state.detailsPromise.then(applyDirty, applyDirty)
      return
    }
    const kinds = scheduler.consumeDirty(state.projectId)
    if (!kinds) return
    // 全部后台重载统一吞掉拒绝：这些调用无人 await，插件也未注册 unhandledrejection 处理器，
    // 一旦 git 失败（路径被删/仓库损坏）会冒泡成未处理的 Promise 拒绝。失败按「本次不刷新」降级，
    // 与 loadDiff 的 catch-and-fallback 一致
    const safeReload = (p: Promise<unknown>) => { p.catch(() => {}) }
    // 提交行数缓存按提交 hash 存：历史被改写（commit / amend / drop / rebase）后旧 hash 的
    // 统计不再可信，必须清空；下一次悬停按新 hash 重取即可（无批量预热，清空代价为零）
    if (kinds.has("log") || kinds.has("logStats")) clearCommitStats()
    // 详情尚未加载：脏标记语义是「已有缓存可能过期」，而不是「立刻启动详情查询」。
    // 收起卡片只需摘要（workingTree/pushStatus 由响应式缓存直接驱动）；首次展开/切到详情
    // Tab 的 ensureDetailsLoaded 本身就会取最新值。跳过这里可避免一次工作区保存让收起卡片
    // 白跑 log/branches/stash 的完整 git 查询。
    if (!state.detailsLoaded) return
    if (kinds.has("log")) {
      safeReload(loadLog(true))
    }
    if (kinds.has("branches")) safeReload(loadBranches(true))
    if (kinds.has("stash")) safeReload(loadStash(true))
    if (kinds.has("tags")) {
      // loadTags 失败时跳过远程 Tag 刷新（否则 .then 不执行且整链成为未处理拒绝）
      safeReload(loadTags(true).then(() => {
        // 推送/删除 Tag 后同步刷新远程 Tag 状态（网络命令后台执行）；
        // 与 TAG 面板懒加载同口径：面板未打开过就跳过，避免未展示面板也付 N 次 ls-remote
        if (state.remoteTagsRequested) loadRemoteTags(true).catch(() => {})
      }))
    }
    if (kinds.has("conflicts")) safeReload(loadConflicts(true))
  }

  // 单值 epoch watch：替代原 5 个按域 watch（每个都读取同一个 cardRefreshSignals 对象，
  // 任一域变更都令全部卡片的全部 watcher 重新求值）。无脏域时本回调立即返回。
  watch(() => scheduler.epoch.value, applyDirty)
  // 卡片重挂载时补消费：卸载期间父层写入的脏标记不会被 watch 捕获
  onMounted(applyDirty)

  // Markdown 文件标识与缺失提示：目录内容变化时目录 mtime 会让缓存自动失效。
  onMounted(refreshMarkdownFiles)
  // 工作区刷新可能来自外部补文档 / 删文档；扫描缓存保证目录未变时只有一次 Map 查找。
  watch(treeVersion, refreshMarkdownFiles)
  // 组件按项目 id 复用：多设备路径切换后必须丢弃旧路径的徽章与缺失判断。
  watch(
    () => resolveValidPath(state.project()),
    (next, previous) => {
      if (next === previous) return
      state.mdFiles.value = []
      state.mdScanState.value = "pending"
      refreshMarkdownFiles()
    },
  )

  return {
    branches: state.branches,
    logEntries: state.logEntries,
    logLoading: state.logLoading,
    commitStatOf,
    commitStatStatusOf,
    ensureCommitStat,
    stashList: state.stashList,
    tags: state.tags,
    tagsLoading: state.tagsLoading,
    tagCommitMap: state.tagCommitMap,
    remoteTags: state.remoteTags,
    conflicts: state.conflicts,
    fileDiffs: state.fileDiffs,
    diffLoading: state.diffLoading,
    diffStatus: state.diffStatus,
    diffMeasures: state.diffMeasures,
    /** 单文件补丁版本是否仍与当前工作区一致（视图据此决定是否重取） */
    isDiffFresh,
    /** 工作区代数（diff 缓存失效判据；审阅流按它判断「内容可能已变」） */
    treeVersion,
    mdFiles: state.mdFiles,
    missingRootDocs,
    detailsError: state.detailsError,
    ensureDetailsLoaded,
    ensureRemoteTags,
    reloadLog,
    refreshTags,
    loadDiff,
    loadChangeset,
  }
}
