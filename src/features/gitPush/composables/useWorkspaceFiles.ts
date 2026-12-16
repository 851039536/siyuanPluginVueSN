// gitPush 工作区文件列表加载（按需拉取 + 会话缓存 + 手动刷新）
//
// 为什么不在卡片挂载时预取：N 张卡 = N 次 git 进程启动（Windows 单次 300–500ms），
// 首页会被拖慢。文件浏览属低频操作，只在弹窗打开时拉一次；重开时先用缓存出内容，再后台刷新。
import type { Ref } from "vue"
import { ref, watch } from "vue"
import { getErrorMessage } from "@/utils/stringUtils"

/** 缓存上限（项目数通常几十，超限淘汰最旧，防已删项目条目常驻） */
const CACHE_MAX = 16

/** 一次刷新请求的结局；`changed` 为 false 时 `files` 保持原引用，避免树无谓重算 */
export interface WorkspaceFilesRefreshResult {
  ok: boolean
  changed: boolean
}

/** 目录 → 上次拉取的文件列表（会话内有效，磁盘变化靠手动刷新/重开时的后台刷新兜底） */
const cache = new Map<string, string[]>()

function remember(dir: string, list: string[]): void {
  cache.delete(dir)
  cache.set(dir, list)
  while (cache.size > CACHE_MAX) {
    const oldest = cache.keys().next().value
    if (oldest === undefined) break
    cache.delete(oldest)
  }
}

/** 路径列表是否逐项相同（同长度 + 同序；列表已排序，顺序即内容的一部分） */
function sameList(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false
  }
  return true
}

/**
 * 工作区文件列表状态。
 * @param resolvePath 取当前项目有效路径（多设备适配，每次调用实时检测）
 * @param loadFiles 实际拉取（由调用方注入 manager 方法，composable 不直接依赖 GitPushManager）
 * @returns 当前列表/加载/错误状态，以及可等待的刷新入口（同目录在飞请求会被复用）
 */
export function useWorkspaceFiles(
  resolvePath: () => string,
  loadFiles: (dir: string) => Promise<string[]>,
): {
  files: Ref<string[]>
  loading: Ref<boolean>
  error: Ref<string>
  refresh: () => Promise<WorkspaceFilesRefreshResult>
} {
  const files = ref<string[]>([])
  const loading = ref(false)
  const error = ref("")

  // 请求序号：路径切换/连续刷新时只用最后一次结果，避免慢请求覆盖新结果
  let seq = 0
  /** 当前在飞的请求；同目录重复刷新直接复用它，避免连续点击拉起多个 git 进程 */
  let inFlight: { dir: string, id: number, promise: Promise<WorkspaceFilesRefreshResult> } | null = null

  /** 作废所有在飞请求并清空当前目录状态（项目路径不可用时） */
  function invalidate(): void {
    seq++
    inFlight = null
    files.value = []
    error.value = ""
    loading.value = false
  }

  function refresh(): Promise<WorkspaceFilesRefreshResult> {
    const dir = resolvePath()
    if (!dir) {
      invalidate()
      return Promise.resolve({ ok: false, changed: false })
    }
    if (inFlight && inFlight.dir === dir) return inFlight.promise

    const my = ++seq
    loading.value = true
    error.value = ""
    const id = my
    const promise = (async (): Promise<WorkspaceFilesRefreshResult> => {
      try {
        const list = await loadFiles(dir)
        // 路径可能已切换：除了序号，再核对一次当前有效路径，避免旧目录结果写入新项目
        if (my !== seq || dir !== resolvePath()) return { ok: false, changed: false }
        // git 输出（tracked 后接 untracked）不是全局有序，浏览器按路径字典序展示
        const sorted = [...list].sort()
        const changed = !sameList(files.value, sorted)
        // 内容没变就不换引用：树行与本地分页不必因后台校准重算/回到首屏
        if (changed) files.value = sorted
        remember(dir, sorted)
        return { ok: true, changed }
      } catch (e) {
        if (my !== seq || dir !== resolvePath()) return { ok: false, changed: false }
        error.value = getErrorMessage(e)
        return { ok: false, changed: false }
      } finally {
        if (my === seq) loading.value = false
        if (inFlight?.id === id) inFlight = null
      }
    })()
    inFlight = { dir, id, promise }
    return promise
  }

  // 路径本身就是数据源：切换项目/设备时先放该目录缓存（没有则清空），再后台校准。
  // 用 sync 监听保证路径一变就作废旧请求，不依赖组件 onMounted 的时机。
  watch(() => resolvePath(), (dir) => {
    if (!dir) {
      invalidate()
      return
    }
    // 旧目录请求仍在飞也不复用：不同目录的列表不能互相覆盖
    inFlight = null
    files.value = cache.get(dir) ?? []
    error.value = ""
    loading.value = false
    void refresh()
  }, { immediate: true, flush: "sync" })

  return { files, loading, error, refresh }
}
