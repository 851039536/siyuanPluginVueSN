// gitPush 自建 Gitea 站点地址（全局偏好，显式保存；不进入项目配置导出）
import type { Ref } from "vue"
import { ref } from "vue"
import type { TypedStorage } from "@/utils/typedStorage"
import { normalizeGiteaSiteUrl, resolveGiteaSiteUrl } from "../utils/platform"
// 插件侧共享 TypedStorage.save 仍是布尔契约，用 feature 内严格保存收敛为抛错（与桌面端行为一致）
import { saveStrict } from "../utils/strictSave"

/**
 * Gitea 站点地址：启动时加载，设置弹窗保存后立即驱动平台菜单与远程识别。
 * 空串表示使用默认地址；非法地址不写存储，保留当前生效值。
 */
export function useGiteaSiteUrl(storage: TypedStorage<string>): {
  giteaSiteUrl: Ref<string>
  loadGiteaSiteUrl: () => Promise<void>
  setGiteaSiteUrl: (raw: string) => Promise<boolean>
} {
  const giteaSiteUrl = ref(resolveGiteaSiteUrl(""))

  async function loadGiteaSiteUrl(): Promise<void> {
    giteaSiteUrl.value = resolveGiteaSiteUrl(await storage.loadOrDefault())
  }

  /**
   * 保存站点地址：留空恢复默认，非法输入返回 false 且不改内存/存储。
   * 保存失败回退内存值并告警，避免设置界面与重启后的实际生效值静默分叉。
   */
  async function setGiteaSiteUrl(raw: string): Promise<boolean> {
    const previous = giteaSiteUrl.value
    const input = raw.trim()
    const normalized = input ? normalizeGiteaSiteUrl(input) : ""
    if (normalized === null) return false
    const next = normalized || resolveGiteaSiteUrl("")
    giteaSiteUrl.value = next
    try {
      await saveStrict(storage, normalized, "git-push-gitea-site-url")
      return true
    } catch (e) {
      console.warn("[gitPush] Gitea 站点地址保存失败，已回退", e)
      if (giteaSiteUrl.value === next) giteaSiteUrl.value = previous
      return false
    }
  }

  return {
    giteaSiteUrl,
    loadGiteaSiteUrl,
    setGiteaSiteUrl,
  }
}
