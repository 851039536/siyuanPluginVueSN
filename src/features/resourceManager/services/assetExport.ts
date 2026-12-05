// 资源导出服务：把选中资源打包为 zip 并通过浏览器下载（jszip 已是项目依赖，不新增包）。
//
// 不走内核 /api/export/exportResources：该接口把 zip 落在工作区并返回相对路径，
// 桌面端还要再解析/定位文件；客户端打包能直接触发下载，行为可预期。

import type { AssetItem } from "../types"
import JSZip from "jszip"
import { getFile } from "@/api"

/** 单次导出体积上限：JSZip 全内存打包，超限容易把渲染进程撑爆 */
export const MAX_EXPORT_BYTES = 300 * 1024 * 1024

export interface ExportResult {
  exported: number
  failed: number
  bytes: number
}

/** 生成安全的下载文件名（去掉路径分隔符与保留字符） */
function safeFileName(name: string): string {
  const cleaned = name.replace(/[\\/:*?"<>|]/g, "_").trim()
  return cleaned || "assets"
}

/** 触发浏览器下载（Electron 渲染进程同效） */
function triggerDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement("a")
  anchor.href = url
  anchor.download = fileName
  anchor.style.display = "none"
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  // 立即 revoke 会让部分内核的下载还没读完就失效，延迟释放
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

/**
 * 把资源打包为 zip 并下载。
 *
 * - 体积超限抛 `Error("too-large")`，由调用方提示改用「打开目录」。
 * - 单个文件读取失败计入 `failed`，不中断整包导出。
 */
export async function exportAssetsZip(items: AssetItem[], archiveName: string): Promise<ExportResult> {
  const totalBytes = items.reduce((sum, item) => sum + item.size, 0)
  if (totalBytes > MAX_EXPORT_BYTES) throw new Error("too-large")

  const zip = new JSZip()
  let failed = 0
  let bytes = 0

  for (const item of items) {
    const blob = await getFile(`/data/${item.diskPath}`)
    if (!blob) {
      failed += 1
      continue
    }
    // zip 内保留分类子目录结构（assets/ 前缀去掉，避免解压后多一层）
    zip.file(item.path.replace(/^assets\//, ""), blob)
    bytes += item.size
  }

  const archive = await zip.generateAsync({
    type: "blob",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  })
  triggerDownload(archive, `${safeFileName(archiveName)}.zip`)

  return {
    exported: items.length - failed,
    failed,
    bytes,
  }
}
