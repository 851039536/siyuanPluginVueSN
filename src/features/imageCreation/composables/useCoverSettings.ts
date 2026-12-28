/**
 * 封面偏好设置：加载（启动即加载）+ 防抖自动保存 + Logo 上传/移除
 *
 * 公共流程（防抖 500ms、卸载冲刷、ready 预载、扩展名校验、putFile、
 * runLoggedOperation 审计、立即落盘）由 useImageAssetSettings 统一实现；
 * 本文件只保留封面差异：深合并、Logo enabled 联动、移除提示与日志文案。
 */
import type { Plugin } from "siyuan"
import type { Ref } from "vue"
import type { ImageCreationI18n } from "../types"
import type { CoverSettings } from "../types/storage"
import { ref } from "vue"
import { useImageAssetSettings } from "./useImageAssetSettings"
import {
  cloneCoverSettings,
  DEFAULT_COVER_SETTINGS,
  ImageCreationStorage,
  mergeCoverSettings,
} from "../types/storage"

/** 封面设置服务（CoverTab / CoverDecorationSettings / CoverPreview 共享同一实例） */
export interface CoverSettingsService {
  /** 偏好设置（响应式） */
  settings: Ref<CoverSettings>
  /** Logo 图片 dataURL（会话内缓存，生成与缩略图共用） */
  logoDataUrl: Ref<string>
  /** 首次加载完成标记 */
  ready: Promise<void>
  /** 上传 Logo（校验类型 + putFile + 更新设置与缓存） */
  uploadLogo: (file: File) => Promise<void>
  /** 移除 Logo */
  removeLogo: () => Promise<void>
  /** 从工作区路径加载 Logo dataURL（会话内缓存） */
  loadLogoDataUrl: (path: string) => Promise<string>
}

export function useCoverSettings(plugin: Plugin, i18n: ImageCreationI18n): CoverSettingsService {
  const storage = new ImageCreationStorage(plugin)
  const settings = ref<CoverSettings>(cloneCoverSettings(DEFAULT_COVER_SETTINGS))
  const core = useImageAssetSettings<CoverSettings>({
    plugin,
    settings,
    loadSettings: async () => mergeCoverSettings(await storage.cover.loadOrDefault()),
    saveSettings: current => storage.cover.save(current),
    getAssetPath: current => current.logo.path,
    setAssetPath: (current, path) => {
      current.logo.path = path
    },
    folder: "cover",
    fileNamePrefix: "cover-logo",
    // Logo 仅在启用且已有路径时预载 dataURL
    shouldPreload: current => current.logo.enabled && current.logo.path !== "",
    onUploaded: (current) => {
      current.logo.enabled = true
    },
    onRemoved: (current) => {
      current.logo.enabled = false
    },
    invalidTypeMessage: i18n.msgLogoTypeInvalid,
    uploadFailedMessage: i18n.msgLogoUploadFailed,
    logAction: "cover.uploadLogo",
    logTitle: i18n.logUploadLogo || i18n.logoUpload,
    logFormatLabel: i18n.logFactFormat,
    loadErrorLog: "Logo 加载失败:",
    uploadErrorLog: "Logo 上传失败:",
    removedNotice: { message: i18n.msgLogoRemoved, duration: 2000 },
  })

  return {
    settings: core.settings,
    logoDataUrl: core.dataUrl,
    ready: core.ready,
    uploadLogo: core.upload,
    removeLogo: core.remove,
    loadLogoDataUrl: core.loadDataUrl,
  }
}
