/**
 * S3 文件管理器目录浏览 composable
 *
 * 维护当前目录前缀、条目列表（delimiter 懒加载 + 有界目录缓存）、排序与
 * 面包屑导航。服务端**明确不支持** delimiter（405/501 等方法集错误）时降级为
 * 全量列举 + 客户端聚合；网络/鉴权错误直接进入 loadError，不再伪装成能力缺陷。
 */
import { computed, onUnmounted, ref, shallowRef } from "vue"
import type { S3Client } from "@/utils/s3/s3Client"
import { listDirAdaptive } from "@/utils/s3/s3ObjectOps"
import { getErrorMessage } from "@/utils/stringUtils"
import type { S3Entry, SortField } from "../types"
import { MAX_CACHE_DIRS, RENDER_BATCH_SIZE } from "../types"
import {
  buildEntries, compareEntries, isPrefixWithin, normalizeListing,
  parentPrefix, prefixFromSegments, relativeSegments,
} from "../utils"

export function useS3Entries(deps: {
  requireClient: () => S3Client
  getRootPrefix: () => string
}) {
  // ========== 状态 ==========

  const currentPrefix = ref("")
  /** 大目录场景用 shallowRef 存储，整体替换避免深层响应式开销 */
  const entries = shallowRef<S3Entry[]>([])
  const loading = ref(false)
  const loadError = ref("")
  /** 当前目录原位刷新中：列表保持挂载，区别于首次/导航加载的 loading */
  const refreshing = ref(false)
  /** 原位刷新失败摘要：保留上次成功列表，由列表上方提示条承载 */
  const refreshError = ref("")
  const sortField = ref<SortField>("name")
  const sortAsc = ref(true)
  /** 增量渲染上限（大目录先渲染一批，"加载更多"递增） */
  const renderLimit = ref(RENDER_BATCH_SIZE)
  /**
   * 搜索过滤词（工具栏输入框绑定；仅作用于当前目录展示，不影响加载）。
   * 置于 filteredEntries 之前：该计算属性直接引用它，先声明后使用可避免
   * 「先用后声明」的阅读顺序陷阱（computed 惰性求值，顺序错了运行时仍不报错，更难发现）。
   */
  const searchQuery = ref("")

  /**
   * 目录缓存：prefix → 条目列表。
   * persistent Modal 不随面板关闭卸载，无上限会在长会话遍历大量目录后持续驻留，
   * 故按插入顺序淘汰最旧条目（Map 保序，等价简易 LRU）。
   */
  const cache = new Map<string, S3Entry[]>()
  /** delimiter 能力探测：true = 服务端明确拒绝 delimiter 参数（405/501 等），后续直接全量列举 */
  let delimiterUnsupported = false
  /**
   * 请求序号：每次 loadDir 自增并记录，响应回来时比对。
   * 快速连续导航（A→B）时 A 的慢响应会晚于 B 返回，若无此令牌会把 B 的列表
   * 覆盖成 A 的内容、并把 currentPrefix 改回 A（面包屑回跳 + 缓存写错位）。
   */
  let requestSeq = 0
  /** 已完成首次列举或命中缓存的目录；null 表示还没有可保留的列表 */
  let loadedPrefix: string | null = null
  /** 加载在途时收到的刷新请求：仅在本次导航最终落在同一目录时才补做 */
  let pendingRefreshPrefix: string | null = null

  // ========== 计算属性 ==========

  const sortedEntries = computed<S3Entry[]>(() =>
    [...entries.value].sort((a, b) => compareEntries(a, b, sortField.value, sortAsc.value)),
  )

  /**
   * 名称子串过滤（大小写不敏感）。空查询原样通过；
   * 过滤作用在排序之后、增量切片之前——搜索结果仍受"加载更多"批大小约束。
   */
  const filteredEntries = computed<S3Entry[]>(() => {
    const q = searchQuery.value.trim().toLowerCase()
    if (!q) { return sortedEntries.value }
    return sortedEntries.value.filter((e) => e.name.toLowerCase().includes(q))
  })

  const visibleEntries = computed(() => filteredEntries.value.slice(0, renderLimit.value))

  const hasMore = computed(() => filteredEntries.value.length > renderLimit.value)

  /** 面包屑段（相对浏览根前缀） */
  const pathSegments = computed(() => relativeSegments(currentPrefix.value, deps.getRootPrefix()))

  const isAtRoot = computed(() => currentPrefix.value === deps.getRootPrefix())

  // ========== 缓存 ==========

  function readCache(prefix: string): S3Entry[] | undefined {
    const hit = cache.get(prefix)
    if (hit) {
      // 刷新为最新：命中后重新插入以维持"末尾 = 最近使用"的顺序
      cache.delete(prefix)
      cache.set(prefix, hit)
    }
    return hit
  }

  function writeCache(prefix: string, value: S3Entry[]): void {
    cache.delete(prefix)
    cache.set(prefix, value)
    while (cache.size > MAX_CACHE_DIRS) {
      const oldest = cache.keys().next()
      if (oldest.done) { break }
      cache.delete(oldest.value)
    }
  }

  // ========== 方法 ==========

  /** 加载指定目录（命中缓存直接展示；force 跳过缓存） */
  async function loadDir(prefix: string, force = false): Promise<void> {
    // 本次请求的令牌：任何赋值前都校验它仍是最新请求，过期响应整体丢弃
    const seq = ++requestSeq
    // 新导航/配置加载优先于在途原位刷新：其收尾不得继续占用刷新态或提示
    refreshing.value = false
    refreshError.value = ""

    if (!force) {
      const cached = readCache(prefix)
      if (cached) {
        entries.value = cached
        currentPrefix.value = prefix
        loadedPrefix = prefix
        renderLimit.value = RENDER_BATCH_SIZE
        loadError.value = ""
        // 缓存命中不经过下方 finally：必须在此熄灭上一个请求遗留的 loading，
        // 否则其响应因令牌过期被丢弃后，loading 再无人复位（列表永久转圈）
        loading.value = false
        flushPendingRefresh()
        return
      }
    }

    loading.value = true
    loadError.value = ""
    refreshError.value = ""
    let succeeded = false
    try {
      const client = deps.requireClient()
      const adaptive = await listDirAdaptive(client, prefix, { delimiterUnsupported })
      delimiterUnsupported = adaptive.delimiterUnsupported

      // delimiter 被静默忽略时（OpenList 等代理返回扁平递归结果）listDir 本身就能成功返回，
      // normalizeListing 会把嵌套对象折回当前层 —— 无需切换到更重的 client.list 全量路径
      const { files, folders } = normalizeListing(adaptive.listing, prefix)

      const built = buildEntries(files, folders)
      // 过期响应：已发起更新的请求，本次结果一律丢弃（不写缓存、不改状态，避免覆盖新目录）
      if (seq !== requestSeq) { return }
      writeCache(prefix, built)
      entries.value = built
      currentPrefix.value = prefix
      loadedPrefix = prefix
      renderLimit.value = RENDER_BATCH_SIZE
      succeeded = true
    } catch (err) {
      if (seq !== requestSeq) { return }
      loadError.value = getErrorMessage(err)
    } finally {
      // 仅最新请求有权结束 loading，否则旧请求的 finally 会提前熄灭新请求的加载态
      if (seq === requestSeq) { loading.value = false }
      if (seq === requestSeq && succeeded) {
        flushPendingRefresh()
      } else if (seq === requestSeq) {
        pendingRefreshPrefix = null
      }
    }
  }

  /** 返回上级目录（不越过浏览根） */
  function navigateUp(): Promise<void> {
    if (isAtRoot.value) { return Promise.resolve() }
    const parent = parentPrefix(currentPrefix.value)
    const root = deps.getRootPrefix()
    return loadDir(parent.length < root.length ? root : parent)
  }

  /** 面包屑跳转：index=-1 回根，否则跳到第 index 段 */
  function navigateToSegment(index: number): Promise<void> {
    const root = deps.getRootPrefix()
    if (index < 0) { return loadDir(root) }
    return loadDir(root + prefixFromSegments(pathSegments.value, index))
  }

  /**
   * 原地刷新当前目录：只失效当前目录缓存，保留列表、搜索/排序、选择集与已加载批次，
   * 失败时保留上次结果并记录 refreshError（不进入首次加载的整块错误态）。
   */
  async function refresh(): Promise<void> {
    // 导航/配置加载在途时不抢序号：记下待刷新目录，加载落在同目录时再补一次新请求
    if (loading.value) {
      pendingRefreshPrefix = currentPrefix.value
      return
    }
    pendingRefreshPrefix = null
    if (loadedPrefix !== currentPrefix.value) { return }
    const prefix = currentPrefix.value
    const seq = ++requestSeq
    // 只删当前目录：刷新期间若离开再返回，不会命中旧缓存；其它目录 LRU 不动
    cache.delete(prefix)
    refreshing.value = true
    // 上一次导航失败留下的整块错误态由本次刷新接管，旧目录列表重新可见
    loadError.value = ""
    refreshError.value = ""
    try {
      const client = deps.requireClient()
      const adaptive = await listDirAdaptive(client, prefix, { delimiterUnsupported })
      delimiterUnsupported = adaptive.delimiterUnsupported
      const { files, folders } = normalizeListing(adaptive.listing, prefix)
      const built = buildEntries(files, folders)
      if (seq !== requestSeq) { return }
      writeCache(prefix, built)
      entries.value = built
    } catch (err) {
      if (seq !== requestSeq) { return }
      refreshError.value = getErrorMessage(err)
    } finally {
      if (seq === requestSeq) { refreshing.value = false }
    }
  }

  /** 在途加载结束后补做被延迟的刷新；加载到了别的目录则丢弃该请求 */
  function flushPendingRefresh(): void {
    const pending = pendingRefreshPrefix
    if (pending === null) { return }
    pendingRefreshPrefix = null
    if (pending === currentPrefix.value && loadedPrefix === pending) {
      void refresh()
    }
  }

  /**
   * 失效目录缓存。
   * 不传前缀 = 清空全部（切换连接/根目录）；传前缀 = 只删该目录及其后代缓存，
   * 避免复制到其他目录或一次小改动就把整个 LRU 清空。
   */
  function invalidateCache(prefixes?: string[]): void {
    if (!prefixes || prefixes.length === 0) {
      cache.clear()
      return
    }
    for (const cachedPrefix of [...cache.keys()]) {
      if (prefixes.some((prefix) => isPrefixWithin(cachedPrefix, prefix))) {
        cache.delete(cachedPrefix)
      }
    }
  }

  /** 重置 delimiter 能力探测（切换 endpoint/bucket 后旧探测结果不再适用） */
  function resetCapabilityProbe(): void {
    delimiterUnsupported = false
  }

  /** 展示下一批条目（大目录增量渲染） */
  function loadMore(): void {
    renderLimit.value += RENDER_BATCH_SIZE
  }

  /** 点击列头切换排序：同字段翻转方向，异字段切换并升序 */
  function toggleSort(field: SortField): void {
    if (sortField.value === field) {
      sortAsc.value = !sortAsc.value
    } else {
      sortField.value = field
      sortAsc.value = true
    }
  }

  // 面板销毁后自增令牌，使在途列举的响应整体失效（不再写缓存与已销毁组件的状态）
  onUnmounted(() => {
    requestSeq++
    pendingRefreshPrefix = null
  })

  return {
    currentPrefix,
    entries,
    loading,
    loadError,
    refreshing,
    refreshError,
    sortField,
    sortAsc,
    sortedEntries,
    visibleEntries,
    hasMore,
    searchQuery,
    pathSegments,
    isAtRoot,
    loadDir,
    navigateUp,
    navigateToSegment,
    refresh,
    invalidateCache,
    resetCapabilityProbe,
    loadMore,
    toggleSort,
  }
}
