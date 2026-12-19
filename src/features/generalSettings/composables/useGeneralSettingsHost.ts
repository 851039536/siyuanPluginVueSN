import type { Plugin } from "siyuan"
import type { GeneralSettings } from "../GeneralSettings"

/** 面板通过宿主实例读取/提交，不直接接触存储槽。 */
export function getGeneralSettingsHost(plugin?: Plugin | null): GeneralSettings | null {
  return (plugin as unknown as { __generalSettings?: GeneralSettings } | null)?.__generalSettings ?? null
}
