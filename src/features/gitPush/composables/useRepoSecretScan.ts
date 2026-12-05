// 敏感信息扫描状态（视图本地）：结果/进度/取消/忽略，全部只驻留内存
//
// 为什么单独成 composable：RepoCleanPanel 已经承担体检、批量体检、向导三套状态；
// 把「扫描 + 取消 + 忽略」收在这里，组件只负责渲染与转发，便于用假 manager 单测。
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
  /** 会话内忽略的命中 id（不持久化：离开视图即失效） */
  const ignored = ref<Set<string>>(new Set())
  let controller: AbortController | null = null
  /** 扫描代号：切换项目/重扫/重置后，旧结果不得写回 */
  let token = 0

  /** 可见命中（去掉已忽略；结果本身已按严重度排序） */
  const findings = computed<SecretFinding[]>(() =>
    (result.value?.findings ?? []).filter((finding) => !ignored.value.has(finding.id)),
  )

  /** 已忽略条数 */
  const ignoredCount = computed(() => {
    const all = result.value?.findings ?? []
    return all.filter((finding) => ignored.value.has(finding.id)).length
  })

  /** 是否已跑过一轮（成功或失败都算） */
  const hasRun = computed(() => !!result.value || !!error.value)

  /** 运行扫描；同一时间只允许一轮 */
  async function run(projectPath: string, scope: SecretScanScope): Promise<void> {
    if (scanning.value || !projectPath) return
    const my = ++token
    const current = new AbortController()
    controller = current
    scanning.value = true
    error.value = ""
    progress.value = initialProgress()

    try {
      const scanned = await manager.scanRepoSecrets(
        projectPath,
        { scope },
        {
          onProgress: (next) => {
            if (my === token) progress.value = next
          },
        },
        current.signal,
      )
      if (my !== token) return
      result.value = scanned
    } catch (e: unknown) {
      if (my !== token || current.signal.aborted) return
      error.value = getErrorMessage(e) || String(e)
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
    ignored.value = new Set()
  }

  /** 忽略一条（会话内） */
  function ignore(id: string): void {
    const next = new Set(ignored.value)
    next.add(id)
    ignored.value = next
  }

  /** 取消忽略 */
  function unignore(id: string): void {
    const next = new Set(ignored.value)
    next.delete(id)
    ignored.value = next
  }

  /** 取消全部忽略（结果列表底部的「已忽略 N 项」入口） */
  function unignoreAll(): void {
    ignored.value = new Set()
  }

  // 视图卸载（切走）时取消：全历史扫描可能连跑数分钟，不能让它继续占 git 进程
  onUnmounted(cancel)

  return {
    result,
    scanning,
    error,
    progress,
    findings,
    ignoredCount,
    hasRun,
    run,
    cancel,
    reset,
    ignore,
    unignore,
    unignoreAll,
  }
}
