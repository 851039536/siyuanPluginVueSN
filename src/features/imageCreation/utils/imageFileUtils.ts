/**
 * 图片文件纯工具：导出 MIME/后缀、上传扩展名白名单、工作区上传路径、Blob → dataURL
 *
 * 封面（Logo）与代码图片（背景图/导出）共用同一真源，避免各处重复维护映射。
 */
import type { ExportFormat } from "../types"

/** 导出格式 → MIME 映射（封面与代码图片共用） */
export const IMAGE_EXPORT_MIME: Record<ExportFormat, string> = {
  png: "image/png",
  jpeg: "image/jpeg",
  webp: "image/webp",
}

/** 导出文件名后缀（jpeg → jpg） */
export function imageExportExtension(format: ExportFormat): string {
  return format === "jpeg" ? "jpg" : format
}

/** 允许上传的图片扩展名（小写、不含点；Logo 与背景图共用） */
export const ALLOWED_IMAGE_EXTENSIONS = ["png", "jpg", "jpeg", "webp"] as const

/**
 * 从文件名取扩展名（小写、不含点）。
 * 与旧实现 `file.name.split(".").pop()?.toLowerCase() ?? ""` 保持一致：
 * 按 "." 分段取最后一段；无 "." 时整串即结果，再由白名单判定是否可上传。
 */
export function extractFileExtension(fileName: string): string {
  return fileName.split(".").pop()?.toLowerCase() ?? ""
}

/** 扩展名是否在上传白名单内（大小写不敏感；入参为不含点的扩展名） */
export function isAllowedImageExtension(ext: string): boolean {
  return (ALLOWED_IMAGE_EXTENSIONS as readonly string[]).includes(ext.toLowerCase())
}

/** 图片上传路径参数 */
export interface ImageUploadPathOptions {
  /** 插件名（思源插件目录名） */
  pluginName: string
  /** 功能内子目录（cover / codeimage） */
  folder: string
  /** 文件名前缀（cover-logo / bg） */
  fileNamePrefix: string
  /** 已校验的扩展名（不含点） */
  extension: string
  /** 时间戳（毫秒，唯一化文件名） */
  timestamp: number
}

/** 生成工作区图片上传路径：data/storage/petal/<plugin>/<folder>/<prefix>-<timestamp>.<ext> */
export function buildImageUploadPath(options: ImageUploadPathOptions): string {
  const { pluginName, folder, fileNamePrefix, extension, timestamp } = options
  return `data/storage/petal/${pluginName}/${folder}/${fileNamePrefix}-${timestamp}.${extension}`
}

/** Blob → dataURL（Logo / 背景图内嵌与缓存用） */
export function fileToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(reader.error ?? new Error("FileReader failed"))
    reader.readAsDataURL(blob)
  })
}
