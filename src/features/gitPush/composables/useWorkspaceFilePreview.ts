// gitPush 工作区文件预览的加载状态（异步读盘 + 过期请求丢弃 + 首读/重读区分）
//
// 换文件必须先清掉旧内容，不能让新路径下短暂显示上一个文件的文本/图片；
// 同一文件因刷新重读时保留旧内容，由组件显示非阻塞的进行中提示，避免预览区闪白。
import type { Ref } from "vue"
import { ref, watch } from "vue"
import type { WorkspaceFilePreview } from "../utils"
import { readWorkspaceFilePreviewAsync } from "../utils"

export interface WorkspaceFilePreviewOptions {
  /** 当前项目根绝对路径（空串 = 不可用） */
  projectPath: () => string
  /** 当前文件相对路径（空串 = 未选中） */
  filePath: () => string
  /** 外部刷新序号；变化即重读当前文件 */
  reloadKey: () => number
  /** 读取实现（测试注入用；默认走真实异步读盘） */
  read?: (projectRoot: string, relPath: string) => Promise<WorkspaceFilePreview>
}

/** 预览结果是否仍属于这份来源（项目根 + 文件路径） */
function sourceKey(projectPath: string, filePath: string): string {
  return `${projectPath}\0${filePath}`
}

/**
 * 工作区文件预览状态。
 * @param opts 路径/重读序号读取器与可注入的读取实现
 * @returns 当前预览结果与加载态；换来源时结果先清空，同来源重读时保留旧结果
 */
export function useWorkspaceFilePreview(opts: WorkspaceFilePreviewOptions): {
  preview: Ref<WorkspaceFilePreview | null>
  loading: Ref<boolean>
} {
  const preview = ref<WorkspaceFilePreview | null>(null)
  const loading = ref(false)
  const read = opts.read ?? readWorkspaceFilePreviewAsync

  // 请求序号：快速切换/连续重读时只应用最后一次结果
  let seq = 0
  /** 当前 preview 归属的来源；换来源要清内容，同来源重读保留 */
  let previewSource = ""

  async function loadPreview(): Promise<void> {
    const my = ++seq
    const projectPath = opts.projectPath()
    const filePath = opts.filePath()
    if (!filePath || !projectPath) {
      preview.value = null
      previewSource = ""
      loading.value = false
      return
    }

    const source = sourceKey(projectPath, filePath)
    if (previewSource !== source) preview.value = null
    loading.value = true
    try {
      const result = await read(projectPath, filePath)
      if (my !== seq) return
      preview.value = result
      previewSource = source
    } catch (e) {
      // 读取函数本身已兜底，这里防编排层意外的同步/异步异常把加载态卡死
      if (my !== seq) return
      preview.value = {
        kind: "error",
        size: 0,
        error: e instanceof Error ? e.message : String(e),
      }
      previewSource = source
    } finally {
      if (my === seq) loading.value = false
    }
  }

  // 首读/换文件/重读都走同一条路径；sync 监听让路径失效立刻作废旧请求
  watch(
    () => [opts.projectPath(), opts.filePath(), opts.reloadKey()] as const,
    () => { void loadPreview() },
    { immediate: true, flush: "sync" },
  )

  return { preview, loading }
}
