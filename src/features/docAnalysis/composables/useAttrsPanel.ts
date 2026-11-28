/**
 * 文档分析功能 - 属性面板状态机（打开/关闭/刷新 + 在途请求令牌）
 */
import { onBeforeUnmount, ref } from "vue"
import { getBlockAttrs } from "@/api"

/**
 * 属性面板状态与操作
 * @param fallbackMessage 加载失败且异常无 message 时的兜底文案（由调用方传入 i18n 文案）
 */
export function useAttrsPanel(fallbackMessage: string) {
  const visible = ref(false)
  const docId = ref("")
  const attrs = ref<Record<string, string> | null>(null)
  const loading = ref(false)
  const error = ref("")

  /** 加载令牌：使在途旧请求失效，避免快速切换文档时旧结果覆盖新结果 */
  let token = 0

  /** 加载指定文档的属性 */
  async function load(id: string) {
    const current = ++token
    attrs.value = null
    error.value = ""
    loading.value = true
    try {
      const data = await getBlockAttrs(id)
      if (current !== token) return
      attrs.value = data
    } catch (e: unknown) {
      if (current !== token) return
      error.value = e instanceof Error ? e.message : fallbackMessage
    } finally {
      if (current === token) loading.value = false
    }
  }

  /** 打开面板并加载属性 */
  function show(id: string) {
    docId.value = id
    visible.value = true
    void load(id)
  }

  /** 关闭面板并清空数据 */
  function close() {
    visible.value = false
    attrs.value = null
    error.value = ""
  }

  /** 重新加载当前文档属性 */
  function refresh() {
    void load(docId.value)
  }

  // 使在途属性加载失效，避免组件销毁后写响应式状态
  onBeforeUnmount(() => { token++ })

  return { visible, docId, attrs, loading, error, show, close, refresh }
}
