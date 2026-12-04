// 当前文档资源 composable：获取活动编辑器文档 ID 并加载其引用的资源列表（含文件大小）
import type { AssetInfo } from "@/api"
import { onUnmounted, ref, shallowRef } from "vue"
import { getDocAssets } from "@/api"
import { getActiveEditorInfo } from "@/utils/siyuanEditor"

/** 取活动文档：官方 API 优先，兼容浮窗与多分屏 */
function getActiveDoc(): { id: string, title: string } | null {
  const info = getActiveEditorInfo()
  return info ? { id: info.id, title: info.title } : null
}

/** 文档资源页签的独立状态与加载逻辑（错误以标志位内联展示，不依赖 toast） */
export function useDocAssets() {
  // 资源列表无需深层响应式
  const docAssets = shallowRef<AssetInfo[]>([])
  const loading = ref(false)
  const noActiveDoc = ref(false)
  const loadError = ref(false)
  const docTitle = ref("")

  // 请求代际令牌：连点刷新时丢弃过期响应，避免旧结果覆盖新结果
  let requestToken = 0
  let disposed = false

  async function loadDocAssets() {
    const token = ++requestToken
    loadError.value = false
    const doc = getActiveDoc()
    if (!doc) {
      if (disposed || token !== requestToken) return
      noActiveDoc.value = true
      docAssets.value = []
      docTitle.value = ""
      return
    }
    noActiveDoc.value = false
    docTitle.value = doc.title
    loading.value = true
    try {
      const result = await getDocAssets(doc.id)
      if (disposed || token !== requestToken) return
      docAssets.value = result?.assets ?? []
    }
    catch (e: unknown) {
      console.error("加载文档资源失败:", e)
      if (disposed || token !== requestToken) return
      docAssets.value = []
      loadError.value = true
    }
    finally {
      if (!disposed && token === requestToken) loading.value = false
    }
  }

  // 组件卸载后不再写状态，避免对已销毁实例做无意义更新
  onUnmounted(() => {
    disposed = true
    requestToken++
  })

  return { docAssets, loading, noActiveDoc, loadError, docTitle, loadDocAssets }
}
