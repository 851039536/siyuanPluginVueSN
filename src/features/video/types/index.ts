/**
 * 视频管理器模块 - 类型定义
 */
import { Plugin } from "siyuan"
import { emitCustomEvent } from "@/utils/eventBus"
import type { VideoFileKind } from "../utils/crypto"

/** 视频列表条目（由目录扫描产出的只读元数据） */
export interface VideoData {
  name: string
  path: string
  category: string
  /** 未知时可为 null；桌面端由 fs.stat 提供 */
  size: number | null
  modTime: number
  kind: VideoFileKind
}

/**
 * FFmpeg 处理结果
 */
export interface FFmpegResult {
  success: boolean
  outputPath?: string
  error?: string
  progress?: number
}

/**
 * yt-dlp 下载结果
 */
export interface YtdlpResult {
  success: boolean
  outputPath?: string
  fileName?: string
  error?: string
  progress?: number
}

/**
 * 视频管理器配置
 */
export interface VideoManagerOptions {
  storagePath?: string
}

/**
 * 视频管理器类
 */
export class VideoManager {
  private plugin: Plugin
  /**
   * 构造时传入的配置（如自定义存储目录）。
   * 对外只读暴露：调用方/调试代码可读取当前生效配置，同时避免出现只写不读的私有字段。
   */
  public readonly options: VideoManagerOptions

  constructor(plugin: Plugin, options: VideoManagerOptions = {}) {
    this.plugin = plugin
    this.options = options
  }

  /**
   * 初始化视频管理器
   */
  public init() {
    this.addCommand()
  }

  /**
   * 添加快捷键命令
   */
  private addCommand() {
    this.plugin.addCommand({
      langKey: "videoManager",
      hotkey: "⌃⌥V",
      callback: () => {
        this.openVideoManager()
      },
    })
  }

  /**
   * 打开视频管理器
   */
  public openVideoManager() {
    // 触发全局事件，由主插件处理
    emitCustomEvent("openVideoManager")
  }

  /**
   * 销毁
   */
  public destroy() {
    // 仅注册命令；不持有需要释放的监听器或定时器
  }
}

// 重新导出子模块
export {
  buildVideoPath,
  clearFFmpegPath,
  compressVideo,
  getCurrentFFmpegPath,
  isFFmpegAvailable,
  mergeVideoAudio,
  mergeVideos,
  setFFmpegPath,
} from "../utils/ffmpeg"
export {
  calculateCompressionRate,
  formatFileSize,
  getWorkspacePath,
} from "../utils/utils"
export {
  clearYtdlpPath,
  downloadVideo,
  getCurrentYtdlpPath,
  getSupportedSites,
  getYtdlpVersion,
  getVideoInfo as getYtdlpVideoInfo,
  isYtdlpAvailable,
  setYtdlpPath,
} from "../utils/ytdlp"
