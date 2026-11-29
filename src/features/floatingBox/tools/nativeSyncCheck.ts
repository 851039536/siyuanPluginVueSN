/**
 * 思源同步 S3 检查 — 悬浮框快捷入口，打开 S3 备份面板并执行一次只读检查
 */
import type { Plugin } from "siyuan"
import type { FloatingTool } from "../types"
import { CUSTOM_EVENTS } from "@/utils/eventBus"
import { createEventDispatchTool } from "./utils"

export function createNativeSyncCheckTool(plugin: Plugin): FloatingTool {
  return createEventDispatchTool(plugin, {
    id: "nativeSyncCheck",
    icon: "mdi:cloud-check-outline",
    eventName: CUSTOM_EVENTS.OPEN_S3_BACKUP_NATIVE_SYNC_CHECK,
  })
}
