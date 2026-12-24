// 图片压缩 composable：选中集合管理、批量压缩、写回原图
//
// 自 imageCompressor 功能块迁入：压缩不再是独立弹窗功能，而是资源管理「图片资源」页签的批量操作。
// 与独立功能块的差异：目标列表直接来自页签已加载的资源路径（无需再全盘扫描 assets 目录），
// 故不再需要 scanner / 分页 / 缩略图 blob URL 管理这三块逻辑。
import type { Ref } from "vue"
import type {
  AssetSelection,
  CompressOptions,
  CompressResult,
  ResourceManagerI18n,
} from "../types"
import {
  computed,
  ref,
  shallowRef,
} from "vue"
import { reportOperation } from "@/utils/operationLog"
import {
  batchCompressImages,
  batchReplaceImages,
  getCompressStats,
} from "../services/compressor"
import { fillTemplate } from "../utils"

/**
 * 压缩结果统计的零值形态（结果为空时展示，避免面板渲染 NaN）。
 *
 * 由 `getCompressStats([])` 派生而非手写：统计对象有 8 个字段，
 * 手写子集会让 `stats` 的推断类型退化为两个分支的联合（消费方读非空分支独有字段即得 `undefined`）。
 * 派生后两分支同型，且服务层新增字段时零值自动跟进。
 * 冻结为只读；`stats` 的空分支返回其浅拷贝，避免消费方误改共享对象。
 */
const EMPTY_STATS = Object.freeze(getCompressStats([]))

/**
 * 图片压缩逻辑，供 useResourceManager 组合复用。
 *
 * 依赖全部经 deps 注入：`imagePaths` 为页签已加载的图片资源（全量，非分页切片），
 * `showMsg` 复用统一提示封装，`selection` 为面板级统一多选（与删除/导出共用）。
 */
export function useImageCompress(deps: {
  /** 当前页签已加载的图片资源路径（全量，非分页切片） */
  imagePaths: Ref<string[]>
  i18n: ResourceManagerI18n
  /** 统一提示出口（由 useResourceManager 注入） */
  showMsg: (msg: string) => void
  /** 面板级统一多选状态（由 useAssetCatalog 提供） */
  selection: AssetSelection
}) {
  const {
    imagePaths,
    i18n,
    showMsg,
    selection,
  } = deps

  const compressing = ref(false)
  const replacing = ref(false)
  const compressDialogOpen = ref(false)
  const compressResults = shallowRef<CompressResult[]>([])
  const compressProgressText = ref("")
  /**
   * 缩略图缓存破坏版本表：路径 → 版本号。
   * 覆盖写回后资源 URL 不变，浏览器会命中旧图缓存，故对已替换路径自增版本，
   * 由 AssetCard 附加为 `?v=N` 强制重取（未替换路径不追加，正常缓存不受影响）。
   */
  const srcVersions = ref<Map<string, number>>(new Map())

  const selectedCount = computed(() => selection.selected.value.size)

  const hasResult = computed(() => compressResults.value.length > 0)

  const stats = computed(() =>
    compressResults.value.length === 0 ? { ...EMPTY_STATS } : getCompressStats(compressResults.value),
  )

  /** 切换选中：直接复用面板级选择态，避免压缩与删除各存一套 */
  function toggleSelect(path: string) {
    selection.toggle(path)
  }

  /**
   * 全选**当前可见**的图片。
   *
   * ⚠️ 必须由调用方传入可见列表（已按分类/搜索筛选），
   * 不能遍历 `imagePaths`（全量图片）——否则「全选」会选中屏幕上并不存在的项，
   * 压缩后连同写回一起覆盖用户没看到的图片。
   */
  function selectAll(visiblePaths: string[]) {
    selection.addMany(visiblePaths)
  }

  function deselectAll() {
    selection.clear()
  }

  /** 批量压缩选中的资源（弹窗确认参数后调用） */
  async function runCompress(options: CompressOptions) {
    compressDialogOpen.value = false

    const targets = imagePaths.value.filter((path) => selection.selected.value.has(path))
    if (targets.length === 0) {
      showMsg(i18n.selectHint)
      return
    }

    compressing.value = true
    compressResults.value = []
    const startedAt = Date.now()
    try {
      const results = await batchCompressImages(
        targets.map((path) => ({ path })),
        options,
        (current, total, path) => {
          compressProgressText.value = `${i18n.compressing} ${current}/${total} - ${path.split("/").pop() ?? path}`
        },
      )
      compressResults.value = results

      const next = getCompressStats(results)
      showMsg(fillTemplate(i18n.compressDoneDetail, {
        success: next.success,
        failed: next.failed,
        ratio: next.averageRatio,
      }))
      // 审计边界：整批压缩结果统计后记一条（含成功/失败数与平均压缩率），不逐张记。
      // 压缩只产出内存结果，真正写盘在 replaceOriginals 单独记录。
      const outcome = next.failed === 0 ? "success" : next.success > 0 ? "partial" : "failed"
      reportOperation(
        {
          module: "resourceManager",
          action: "resource.compress",
          title: i18n.compress,
          facts: [
            { label: i18n.logFactTotal, value: String(next.total) },
          ],
        },
        {
          outcome,
          facts: [
            { label: i18n.logFactSuccess, value: String(next.success) },
            { label: i18n.logFactFailed, value: String(next.failed) },
            { label: i18n.compressRatio, value: `${next.averageRatio}%` },
          ],
          ...(outcome === "failed" ? { error: i18n.logCompressFailed } : {}),
          durationMs: Date.now() - startedAt,
        },
      )
    }
    catch (e: unknown) {
      // 服务层已逐张兜底，此处捕获的是批次级意外异常（如回调抛错）；
      // 不吞掉：明确提示并留痕，避免 Promise 拒绝无人接管
      console.error("批量压缩失败:", e)
      showMsg(fillTemplate(i18n.compressBatchFailed, {
        error: e instanceof Error ? e.message : String(e),
      }))
      reportOperation(
        {
          module: "resourceManager",
          action: "resource.compress",
          title: i18n.compress,
          facts: [{ label: i18n.logFactTotal, value: String(targets.length) }],
        },
        {
          outcome: "failed",
          facts: [
            { label: i18n.logFactSuccess, value: "0" },
            { label: i18n.logFactFailed, value: String(targets.length) },
          ],
          error: i18n.logCompressFailed,
          durationMs: Date.now() - startedAt,
        },
      )
    }
    finally {
      compressing.value = false
      compressProgressText.value = ""
    }
  }

  /**
   * 将压缩结果写回原路径（覆盖原图）。
   *
   * 写回成功后由本 composable 内部释放这些路径的选中态：
   * 缩略图缓存失效走自增版本号（见 `bumpSrcVersions`），选中态走 `mutateSelection`，父层无需回调。
   */
  async function replaceOriginals() {
    if (compressResults.value.length === 0) return

    replacing.value = true
    const startedAt = Date.now()
    const total = compressResults.value.length
    try {
      const {
        success,
        failed,
      } = await batchReplaceImages(
        compressResults.value,
        (current, total) => {
          compressProgressText.value = `${i18n.replacing} ${current}/${total}`
        },
      )

      const replacedPaths = compressResults.value
        .filter((r) => r.success)
        .map((r) => r.originalPath)

      compressResults.value = []
      if (replacedPaths.length > 0) {
        // 磁盘内容已变但 URL 未变，须让缩略图绕过旧缓存
        bumpSrcVersions(replacedPaths)
        // 已替换的路径不再需要保留选中态
        selection.removeMany(replacedPaths)
      }

      showMsg(fillTemplate(i18n.replaceDoneDetail, {
        success,
        failed,
      }))
      // 审计边界：整批写回原图结束后记一条（含成功/失败数），不逐张记。
      const outcome = failed === 0 ? "success" : success > 0 ? "partial" : "failed"
      reportOperation(
        {
          module: "resourceManager",
          action: "resource.compressReplace",
          title: i18n.replaceOriginals,
          facts: [{ label: i18n.logFactTotal, value: String(total) }],
        },
        {
          outcome,
          facts: [
            { label: i18n.logFactSuccess, value: String(success) },
            { label: i18n.logFactFailed, value: String(failed) },
          ],
          ...(outcome === "failed" ? { error: i18n.replaceFailed } : {}),
          durationMs: Date.now() - startedAt,
        },
      )
    }
    catch (e: unknown) {
      // 保留 compressResults 不清空：写回中途失败时用户可修复后重试
      console.error("写回原图失败:", e)
      showMsg(i18n.replaceFailed)
      reportOperation(
        {
          module: "resourceManager",
          action: "resource.compressReplace",
          title: i18n.replaceOriginals,
          facts: [{ label: i18n.logFactTotal, value: String(total) }],
        },
        {
          outcome: "failed",
          facts: [
            { label: i18n.logFactSuccess, value: "0" },
            { label: i18n.logFactFailed, value: String(total) },
          ],
          error: i18n.replaceFailed,
          durationMs: Date.now() - startedAt,
        },
      )
    }
    finally {
      replacing.value = false
      compressProgressText.value = ""
    }
  }

  /** 清空压缩结果面板（不写盘） */
  function clearResults() {
    compressResults.value = []
  }

  /** 自增指定路径的缩略图版本，强制浏览器重取被覆盖的图片 */
  function bumpSrcVersions(paths: string[]) {
    const next = new Map(srcVersions.value)
    for (const path of paths) next.set(path, (next.get(path) ?? 0) + 1)
    srcVersions.value = next
  }

  return {
    selectedPaths: selection.selected,
    selectedCount,
    compressing,
    replacing,
    compressDialogOpen,
    compressProgressText,
    hasResult,
    stats,
    srcVersions,
    toggleSelect,
    selectAll,
    deselectAll,
    runCompress,
    replaceOriginals,
    clearResults,
  }
}
