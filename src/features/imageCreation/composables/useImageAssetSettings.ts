/**
 * 图片设置服务公共实现（封面 Logo / 代码图片背景图共用）
 *
 * 统一处理：启动加载 + 防抖自动保存（500ms）+ 卸载冲刷 + ready 预载 dataURL +
 * 上传扩展名校验 + putFile + runLoggedOperation 审计 + 关键操作立即落盘。
 * 差异点（存储槽位、字段路径、合并策略、Logo enabled 副作用、移除提示、日志文案）
 * 由调用方通过参数注入。
 */
import type { Plugin } from "siyuan"
import type { Ref } from "vue"
import {
  onUnmounted,
  ref,
  watch,
} from "vue"
import { showMessage } from "siyuan"
import { getFile, putFile } from "@/api"
import { runLoggedOperation } from "@/utils/operationLog"
import {
  buildImageUploadPath,
  extractFileExtension,
  fileToDataUrl,
  isAllowedImageExtension,
} from "../utils/imageFileUtils"

/** 防抖自动保存间隔（ms） */
const SAVE_DEBOUNCE_MS = 500

/** 移除图片后的提示（不传 = 静默移除） */
export interface ImageAssetRemovedNotice {
  message: string
  duration: number
}

export interface ImageAssetSettingsOptions<S> {
  /** 插件实例（上传路径取 plugin.name） */
  plugin: Plugin
  /** 响应式偏好设置（由调用方按各自默认值创建后传入，保证 ref 身份不变） */
  settings: Ref<S>
  /** 读取已保存设置并完成默认值合并（封面深合并 / 代码图浅合并由调用方决定） */
  loadSettings: () => Promise<S>
  /** 立即写盘（防抖结束或关键操作时调用） */
  saveSettings: (settings: S) => Promise<unknown>
  /** 读取当前图片在设置中的工作区路径 */
  getAssetPath: (settings: S) => string
  /** 将图片工作区路径写入设置 */
  setAssetPath: (settings: S, path: string) => void
  /** 上传路径子目录（cover / codeimage） */
  folder: string
  /** 上传文件名前缀（cover-logo / bg） */
  fileNamePrefix: string
  /** ready 后是否后台预载 dataURL（默认：路径非空） */
  shouldPreload?: (settings: S) => boolean
  /** 上传成功、写入路径后的设置副作用（如 Logo enabled = true） */
  onUploaded?: (settings: S) => void
  /** 移除时、清空路径后的设置副作用（如 Logo enabled = false） */
  onRemoved?: (settings: S) => void
  /** 扩展名校验失败提示 */
  invalidTypeMessage: string
  /** 上传失败提示（同时作为操作日志错误原因） */
  uploadFailedMessage: string
  /** 操作日志：动作代码 */
  logAction: string
  /** 操作日志：动作标题 */
  logTitle: string
  /** 操作日志：格式事实标签 */
  logFormatLabel: string
  /** 加载 dataURL 失败时的 console 前缀 */
  loadErrorLog: string
  /** 上传失败时的 console 前缀 */
  uploadErrorLog: string
  /** 移除成功后的提示（不传 = 静默移除） */
  removedNotice?: ImageAssetRemovedNotice
}

export interface ImageAssetSettingsCore<S> {
  /** 偏好设置（响应式） */
  settings: Ref<S>
  /** 图片 dataURL（会话内缓存，预览/生成/缩略图共用） */
  dataUrl: Ref<string>
  /** 首次加载完成标记 */
  ready: Promise<void>
  /** 上传图片（校验类型 + putFile + 更新设置与缓存） */
  upload: (file: File) => Promise<void>
  /** 移除图片（清空路径与缓存并立即落盘） */
  remove: () => Promise<void>
  /** 从工作区路径加载 dataURL（会话内缓存） */
  loadDataUrl: (path: string) => Promise<string>
}

export function useImageAssetSettings<S>(options: ImageAssetSettingsOptions<S>): ImageAssetSettingsCore<S> {
  const {
    plugin,
    settings,
    loadSettings,
    saveSettings,
    getAssetPath,
    setAssetPath,
    folder,
    fileNamePrefix,
    shouldPreload = (saved: S) => Boolean(getAssetPath(saved)),
    onUploaded,
    onRemoved,
    invalidTypeMessage,
    uploadFailedMessage,
    logAction,
    logTitle,
    logFormatLabel,
    loadErrorLog,
    uploadErrorLog,
    removedNotice,
  } = options

  const dataUrl = ref("")
  const loading = ref(true)

  let saveTimer: ReturnType<typeof setTimeout> | null = null
  const save = (): void => {
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = setTimeout(() => {
      saveTimer = null
      void saveSettings(settings.value)
    }, SAVE_DEBOUNCE_MS)
  }

  // 防抖自动保存（深度监听；加载完成前不落盘）
  watch(
    settings,
    () => {
      if (loading.value) return
      save()
    },
    { deep: true },
  )

  // 卸载时冲刷未保存的修改
  onUnmounted(() => {
    if (saveTimer) {
      clearTimeout(saveTimer)
      void saveSettings(settings.value)
    }
  })

  const loadDataUrl = async (path: string): Promise<string> => {
    if (dataUrl.value) return dataUrl.value
    try {
      const blob = await getFile(path)
      if (!blob) return ""
      const url = await fileToDataUrl(blob)
      dataUrl.value = url
      return url
    } catch (error) {
      console.error(loadErrorLog, error)
      return ""
    }
  }

  const ready = (async () => {
    try {
      settings.value = await loadSettings()
    } finally {
      loading.value = false
    }
    // 已有持久化图片时后台预载 dataURL（缩略图 / 预览 / 导出复用）
    if (shouldPreload(settings.value)) {
      void loadDataUrl(getAssetPath(settings.value)).catch(() => { /* 预载失败由使用方降级处理 */ })
    }
  })()

  const upload = async (file: File): Promise<void> => {
    const ext = extractFileExtension(file.name)
    if (!isAllowedImageExtension(ext)) {
      showMessage(invalidTypeMessage, 3000, "error")
      return
    }
    try {
      // 审计边界：类型校验通过后，包住图片文件写入与设置更新一次。
      // 只记原始文件名与格式，不记图片内容 / dataURL。
      await runLoggedOperation(
        {
          module: "imageCreation",
          action: logAction,
          title: logTitle,
          target: file.name,
          facts: [{ label: logFormatLabel, value: ext.toUpperCase() }],
        },
        async () => {
          const path = buildImageUploadPath({
            pluginName: plugin.name,
            folder,
            fileNamePrefix,
            extension: ext,
            timestamp: Date.now(),
          })
          await putFile(path, false, file)
          setAssetPath(settings.value, path)
          onUploaded?.(settings.value)
          dataUrl.value = await fileToDataUrl(file)
          // 图片关键操作立即落盘（不等防抖）
          void saveSettings(settings.value)
        },
        { classifyError: () => ({ error: uploadFailedMessage }) },
      )
    } catch (error) {
      console.error(uploadErrorLog, error)
      showMessage(uploadFailedMessage, 3000, "error")
    }
  }

  const remove = async (): Promise<void> => {
    setAssetPath(settings.value, "")
    onRemoved?.(settings.value)
    dataUrl.value = ""
    void saveSettings(settings.value)
    if (removedNotice) {
      showMessage(removedNotice.message, removedNotice.duration, "info")
    }
  }

  return {
    settings,
    dataUrl,
    ready,
    upload,
    remove,
    loadDataUrl,
  }
}
