// 密码箱 i18n 取词：`plugin.i18n.passwordVault` 命名空间 + 缺失键回退
//
// 说明：密码箱存量组件仍有硬编码中文（待逐步接入），此工具供**新 UI**（备份/设置）使用；
// 键缺失时回退键名而不是抛错，避免漏翻译导致面板空白。
import { usePlugin } from "@/main"

export interface VaultI18n {
  /** 取文案并替换 `{name}` 占位符 */
  t: (key: string, params?: Record<string, string | number>) => string
  /** 原始分片（需要整表传给子组件时用） */
  table: Record<string, string>
}

export function useVaultI18n(): VaultI18n {
  const plugin = usePlugin()
  const table = ((plugin?.i18n as unknown as Record<string, unknown>)?.passwordVault ?? {}) as Record<string, string>

  function t(key: string, params?: Record<string, string | number>): string {
    let text = table[key] ?? key
    if (params) {
      for (const [name, value] of Object.entries(params)) {
        text = text.split(`{${name}}`).join(String(value))
      }
    }
    return text
  }

  return {
    t,
    table,
  }
}
