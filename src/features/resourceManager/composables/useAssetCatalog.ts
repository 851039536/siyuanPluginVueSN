// 资源目录 composable：目录加载编排 + 浏览视图状态（搜索/筛选/排序/多选）。
//
// 目录数据由 services/assetCatalog 提供（两阶段 + 缓存），本文件只负责「状态与派生」，
// 不直接发请求，方便单测与复用。

import type { Ref } from "vue"
import type {
  AssetCatalogSnapshot,
  AssetItem,
  AssetKind,
  AssetSelection,
  AssetSortBy,
  ResourceManagerI18n,
  SortDirection,
} from "../types"
import type { AssetStats } from "../utils/assetList"
import {
  computed,
  ref,
  shallowRef,
} from "vue"
import {
  invalidateAssetCatalog,
  loadAssetCatalog,
} from "../services/assetCatalog"
import {
  filterAssets,
  sortAssets,
  summarizeByKind,
  totalAssetBytes,
} from "../utils/assetList"

export interface UseAssetCatalogDeps {
  i18n: ResourceManagerI18n
  /** 统一提示出口（由 useResourceManager 注入） */
  showMsg: (msg: string) => void
  /** 面板挂载状态：卸载后不再写入响应式状态 */
  isMounted: Ref<boolean>
  /** 已归类目录前缀（如 `assets/images/`），用于「待分类」视图排除 */
  getCategoryPrefixes: () => string[]
}

export function useAssetCatalog(deps: UseAssetCatalogDeps) {
  const {
    i18n,
    showMsg,
    isMounted,
    getCategoryPrefixes,
  } = deps

  const assets = shallowRef<AssetItem[]>([])
  const loading = ref(false)
  const phase = ref<"idle" | "files" | "complete">("idle")
  const degraded = ref(false)
  const source = ref<"local-fs" | "kernel">("local-fs")

  // ── 浏览状态 ──
  const query = ref("")
  const kindFilter = ref<AssetKind | "all">("all")
  const categoryFilter = ref("")
  const onlyUnreferenced = ref(false)
  const onlyLarge = ref(false)
  const sortBy = ref<AssetSortBy>("name")
  const sortDir = ref<SortDirection>("asc")

  /** 多选集合：压缩/删除/导出共用同一份，避免各功能各存一套导致「选中的看不见」 */
  const selectedPaths = ref<Set<string>>(new Set())

  function mutateSelection(operation: (set: Set<string>) => void) {
    const next = new Set(selectedPaths.value)
    operation(next)
    selectedPaths.value = next
  }

  function toggle(path: string) {
    mutateSelection((set) => {
      if (set.has(path)) set.delete(path)
      else set.add(path)
    })
  }

  function addMany(paths: string[]) {
    mutateSelection((set) => {
      paths.forEach((path) => set.add(path))
    })
  }

  function removeMany(paths: string[]) {
    if (paths.length === 0) return
    const removed = new Set(paths)
    mutateSelection((set) => {
      removed.forEach((path) => set.delete(path))
    })
  }

  function clear() {
    if (selectedPaths.value.size === 0) return
    selectedPaths.value = new Set()
  }

  const selection: AssetSelection = {
    selected: selectedPaths,
    toggle,
    addMany,
    removeMany,
    clear,
  }

  // ── 派生数据 ──
  const filteredAssets = computed(() => filterAssets(assets.value, {
    query: query.value,
    kind: kindFilter.value,
    categoryKey: categoryFilter.value,
    categoryPrefixes: getCategoryPrefixes(),
    onlyUnreferenced: onlyUnreferenced.value,
    onlyLarge: onlyLarge.value,
  }))

  const visibleAssets = computed(() => sortAssets(filteredAssets.value, sortBy.value, sortDir.value))

  const totalAssetCount = computed(() => filteredAssets.value.length)
  const totalBytes = computed(() => totalAssetBytes(assets.value))
  const filteredBytes = computed(() => totalAssetBytes(filteredAssets.value))
  const stats = computed<AssetStats>(() => summarizeByKind(assets.value))

  const selectedCount = computed(() => selectedPaths.value.size)
  const selectedAssets = computed(() => assets.value.filter((item) => selectedPaths.value.has(item.path)))
  const selectedBytes = computed(() => totalAssetBytes(selectedAssets.value))
  const allVisibleSelected = computed(() =>
    visibleAssets.value.length > 0 && visibleAssets.value.every((item) => selectedPaths.value.has(item.path)),
  )
  const visibleImagePaths = computed(() =>
    visibleAssets.value.filter((item) => item.kind === "image").map((item) => item.path),
  )

  // ── 加载 ──

  let requestToken = 0

  /** 把快照写入响应式状态，并剔除已不存在的选中项 */
  function applySnapshot(snapshot: AssetCatalogSnapshot) {
    assets.value = snapshot.items
    phase.value = snapshot.phase
    degraded.value = snapshot.degraded
    source.value = snapshot.source

    if (selectedPaths.value.size > 0) {
      const existing = new Set(snapshot.items.map((item) => item.path))
      const stale = [...selectedPaths.value].filter((path) => !existing.has(path))
      if (stale.length > 0) removeMany(stale)
    }
  }

  /** 重新加载目录；force=true 时跳过 90s 缓存 */
  async function reload(force = false): Promise<void> {
    const token = ++requestToken
    loading.value = true
    try {
      const snapshot = await loadAssetCatalog({
        force,
        onFiles: (partial) => {
          if (!isMounted.value || token !== requestToken) return
          applySnapshot(partial)
        },
      })
      if (!isMounted.value || token !== requestToken) return
      applySnapshot(snapshot)
    }
    catch (e: unknown) {
      console.error("加载资源目录失败:", e)
      if (isMounted.value && token === requestToken) showMsg(i18n.loadFailed)
    }
    finally {
      if (isMounted.value && token === requestToken) loading.value = false
    }
  }

  /** 清除服务层缓存（写入类操作后调用，下次 reload 必然重扫） */
  function invalidate() {
    invalidateAssetCatalog()
  }

  /** 删除/移动后就地维护列表，避免立刻全量重扫 */
  function removePaths(paths: string[]) {
    if (paths.length === 0) return
    const removed = new Set(paths)
    assets.value = assets.value.filter((item) => !removed.has(item.path))
    removeMany(paths)
    invalidate()
  }

  /** 重命名/移动后同步路径（保持引用计数等元数据不变） */
  function replacePath(oldPath: string, newPath: string) {
    const index = assets.value.findIndex((item) => item.path === oldPath)
    if (index < 0) return
    const prev = assets.value[index]
    const next: AssetItem = {
      ...prev,
      path: newPath,
      diskPath: newPath,
      name: newPath.split("/").pop() ?? prev.name,
    }
    const copy = [...assets.value]
    copy[index] = next
    assets.value = copy
    mutateSelection((set) => {
      if (set.delete(oldPath)) set.add(newPath)
    })
    invalidate()
  }

  /** 重置所有筛选条件（保留排序，符合「清空搜索但仍按当前排序看」的习惯） */
  function clearFilters() {
    query.value = ""
    kindFilter.value = "all"
    onlyUnreferenced.value = false
    onlyLarge.value = false
  }

  return {
    // 数据
    assets,
    loading,
    phase,
    degraded,
    source,
    // 筛选/排序
    query,
    kindFilter,
    categoryFilter,
    onlyUnreferenced,
    onlyLarge,
    sortBy,
    sortDir,
    clearFilters,
    // 派生
    visibleAssets,
    totalAssetCount,
    totalBytes,
    filteredBytes,
    stats,
    // 选择
    selection,
    selectedPaths,
    selectedAssets,
    selectedCount,
    selectedBytes,
    allVisibleSelected,
    visibleImagePaths,
    toggleSelect: toggle,
    selectAllVisible: () => addMany(visibleAssets.value.map((item) => item.path)),
    clearSelection: clear,
    // 加载与维护
    reload,
    invalidate,
    removePaths,
    replacePath,
  }
}
