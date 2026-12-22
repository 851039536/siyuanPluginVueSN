// gitPush 提交类宿主动窗体的审阅页数据：按需拉取一次该提交的文件清单（只读）
import type { FileChange, GitProject, GitPushManager } from "../types"
import { ref } from "vue"
import { getErrorMessage } from "@/utils/stringUtils"
import { resolveValidPath } from "../utils"

/**
 * 修正信息 / 删除提交 / 远程差异提交的「改动审阅」页共用：
 * 懒加载提交文件清单，加载中 / 失败分别暴露，成功后同一 hash 不再重复发 git。
 *
 * @param manager 项目 manager（仅调用只读的 getCommitFiles）
 * @param getProject 当前项目 getter（项目未加载完成时返回空，ensure 直接返回）
 * @param getHash 当前要审阅的提交 hash getter（远程差异弹窗会随展开行变化）
 */
export function useCommitReviewFiles(
  manager: Pick<GitPushManager, "getCommitFiles">,
  getProject: () => GitProject | null | undefined,
  getHash: () => string,
) {
  const files = ref<FileChange[]>([])
  const loading = ref(false)
  const error = ref("")
  /** 最近一次成功加载对应的「路径 + 提交」；空串 = 尚未加载 */
  let loadedKey = ""
  /** 正在加载对应的「路径 + 提交」；同键重复触发只复用已有请求 */
  let pendingKey = ""
  /** 请求代次：提交或项目路径变化后，旧响应无论成功失败都不得写回 */
  let requestSeq = 0

  async function ensure() {
    const hash = getHash()
    const project = getProject()
    const path = project ? resolveValidPath(project) : ""
    const key = hash && path ? `${path}\0${hash}` : ""
    if (!key) {
      requestSeq++
      pendingKey = ""
      loadedKey = ""
      loading.value = false
      error.value = ""
      files.value = []
      return
    }
    if (loadedKey === key || pendingKey === key) return
    // 目标已变：先清掉上一提交的清单和错误，旧请求由代次直接作废，
    // 不再靠「最后返回者覆盖」这种会串提交的约定。
    requestSeq++
    const seq = requestSeq
    pendingKey = key
    loadedKey = ""
    loading.value = true
    error.value = ""
    files.value = []
    try {
      const result = await manager.getCommitFiles(path, hash)
      if (seq !== requestSeq) return
      files.value = result
      loadedKey = key
    } catch (e: unknown) {
      if (seq !== requestSeq) return
      files.value = []
      error.value = getErrorMessage(e) || String(e)
    } finally {
      if (seq === requestSeq) {
        pendingKey = ""
        loading.value = false
      }
    }
  }

  return {
    files,
    loading,
    error,
    ensure,
  }
}
