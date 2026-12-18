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
  /** 最近一次成功加载对应的提交 hash；空串 = 尚未加载 */
  let loadedHash = ""
  /** 正在加载的提交 hash；避免同一提交的重复触发（模板中的 open 与点击可能同轮到达） */
  let pendingHash = ""

  async function ensure() {
    const hash = getHash()
    if (!hash || loadedHash === hash || pendingHash === hash) return
    const project = getProject()
    if (!project) return
    const path = resolveValidPath(project)
    if (!path) {
      files.value = []
      return
    }
    pendingHash = hash
    loading.value = true
    error.value = ""
    try {
      files.value = await manager.getCommitFiles(path, hash)
      loadedHash = hash
    } catch (e: unknown) {
      error.value = getErrorMessage(e) || String(e)
    } finally {
      pendingHash = ""
      loading.value = false
    }
  }

  return {
    files,
    loading,
    error,
    ensure,
  }
}
