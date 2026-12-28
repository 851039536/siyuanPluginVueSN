/**
 * 代码图片偏好设置：加载（启动即加载）+ 防抖自动保存 + 背景图上传/移除
 *
 * 公共流程（防抖 500ms、卸载冲刷、ready 预载、扩展名校验、putFile、
 * runLoggedOperation 审计、立即落盘）由 useImageAssetSettings 统一实现；
 * 本文件只保留代码图差异：浅合并、静默移除、updatePrefs 与日志文案。
 */
import type { Plugin } from "siyuan"
import type { Ref } from "vue"
import type { ImageCreationI18n } from "../types"
import type { CodeImageSettings } from "../types/storage"
import { ref } from "vue"
import { useImageAssetSettings } from "./useImageAssetSettings"
import {
  DEFAULT_CODE_IMAGE_SETTINGS,
  ImageCreationStorage,
} from "../types/storage"

/** 代码图片设置服务（CodeImageTab / 装饰设置 / 候选条共享同一实例） */
export interface CodeImageSettingsService {
  /** 偏好设置（响应式） */
  settings: Ref<CodeImageSettings>
  /** 背景图 dataURL（会话内缓存，预览/导出/缩略图共用） */
  bgImageDataUrl: Ref<string>
  /** 首次加载完成标记 */
  ready: Promise<void>
  /** 上传背景图（校验类型 + putFile + 更新设置与缓存） */
  uploadBgImage: (file: File) => Promise<void>
  /** 移除背景图 */
  removeBgImage: () => Promise<void>
  /** 从工作区路径加载背景图 dataURL（会话内缓存） */
  loadBgImageDataUrl: (path: string) => Promise<string>
  /** 从工作状态同步偏好（JSON 比对避免无谓落盘） */
  updatePrefs: (prefs: CodeImageSettings) => void
}

export function useCodeImageSettings(plugin: Plugin, i18n: ImageCreationI18n): CodeImageSettingsService {
  const storage = new ImageCreationStorage(plugin)
  const settings = ref<CodeImageSettings>({ ...DEFAULT_CODE_IMAGE_SETTINGS })
  const core = useImageAssetSettings<CodeImageSettings>({
    plugin,
    settings,
    loadSettings: async () => ({ ...DEFAULT_CODE_IMAGE_SETTINGS, ...(await storage.codeImage.loadOrDefault()) }),
    saveSettings: current => storage.codeImage.save(current),
    getAssetPath: current => current.bgImagePath,
    setAssetPath: (current, path) => {
      current.bgImagePath = path
    },
    folder: "codeimage",
    fileNamePrefix: "bg",
    invalidTypeMessage: i18n.msgBgImageTypeInvalid,
    uploadFailedMessage: i18n.msgBgImageUploadFailed,
    logAction: "codeImage.uploadBg",
    logTitle: i18n.logUploadBgImage || i18n.bgImageUpload,
    logFormatLabel: i18n.logFactFormat,
    loadErrorLog: "背景图加载失败:",
    uploadErrorLog: "背景图上传失败:",
  })

  const updatePrefs = (prefs: CodeImageSettings): void => {
    if (JSON.stringify(settings.value) === JSON.stringify(prefs)) return
    settings.value = { ...prefs }
  }

  return {
    settings: core.settings,
    bgImageDataUrl: core.dataUrl,
    ready: core.ready,
    uploadBgImage: core.upload,
    removeBgImage: core.remove,
    loadBgImageDataUrl: core.loadDataUrl,
    updatePrefs,
  }
}
