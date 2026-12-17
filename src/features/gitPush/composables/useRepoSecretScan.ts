// 敏感信息扫描状态（视图本地）：结果/进度/取消，全部只驻留内存
//
// 为什么单独成 composable：RepoCleanPanel 已经承担体检、批量体检、向导三套状态；
// 把「扫描 + 取消」收在这里，组件只负责渲染与转发，便于用假 manager 单测。
// 标记筛选不在这里做：扫描永远返回全部命中，折叠口径由 secretResolution 纯函数决定。
import type { GitPushManager, SecretFinding, SecretScanProgress, SecretScanResult, SecretScanScope } from "../types"
import { computed, onUnmounted, ref } from "vue"
import { getErrorMessage } from "@/utils/stringUtils"

/** 初始进度（phase=count 表示还没开始读历史） */
function initialProgress(): SecretScanProgress {
  return { phase: "count", scannedCommits: 0, totalCommits: 0, findings: 0 }
}

export function useRepoSecretScan(manager: GitPushManager) {
  const result = ref<SecretScanResult | null>(null)
  const scanning = ref(false)
  /** 扫描失败原因（非空时区块显示错误条） */
  const error = ref("")
  const progress = ref<SecretScanProgress>(initialProgress())
  let controller: AbortController | null = null
  /** 扫描代号：切换项目/重扫/重置后，旧结果不得写回 */
  let token = 0

  /** 原始命中（已按严重度排序）；是否显示交给标记筛选层 */
  const findings = computed<SecretFinding[]>(() => result.value?.findings ?? [])

  /** 运行扫描；同一时间只允许一轮 */
  async function run(projectPath: string, scope: SecretScanScope, markerKey = ""): Promise<SecretScanResult | null> {
    if (scanning.value || !projectPath) return null
    const my = ++token
    const current = new AbortController()
    controller = current
    scanning.value = true
    error.value = ""
    progress.value = initialProgress()

    try {
      const scanned = await manager.scanRepoSecrets(
        projectPath,
        { scope, ...(markerKey ? { markerKey } : {}) },
        {
          onProgress: (next) => {
            if (my === token) progress.value = next
          },
        },
        current.signal,
      )
      if (my !== token) return null
      result.value = scanned
      return scanned
    } catch (e: unknown) {
      if (my !== token || current.signal.aborted) return null
      error.value = getErrorMessage(e) || String(e)
      return null
    } finally {
      if (my === token) {
        scanning.value = false
        controller = null
      }
    }
  }

  /** 取消在飞扫描（保留已有结果） */
  function cancel(): void {
    controller?.abort()
    controller = null
    scanning.value = false
  }

  /** 切换项目/卸载：取消并清空全部状态（结果不跨项目复用） */
  function reset(): void {
    token++
    controller?.abort()
    controller = null
    scanning.value = false
    result.value = null
    error.value = ""
    progress.value = initialProgress()
  }

  // 视图卸载（切走）时取消：全历史扫描可能连跑数分钟，不能让它继续占 git 进程
  onUnmounted(cancel)

  return {
    result,
    scanning,
    error,
    progress,
    findings,
    run,
    cancel,
    reset,
  }
}
