/**
 * S3 扩展对象操作（共享层）
 *
 * 基于 S3Client.sendRequest 的目录式列举（delimiter=/）、对象复制（CopyObject）
 * 与文件夹占位对象创建。独立模块承载以避免 s3Client.ts 突破单文件行数阈值。
 */
import type { S3Client } from "./s3Client"
import { createAbortError, MAX_LIST_PAGES, S3ListingIncompleteError } from "./s3Client"
import type { S3FileInfo } from "./types"
import { parseListDirXml, formatS3Error, isS3MethodUnsupported, parseS3Error, S3HttpError } from "./s3Protocol"

// ========== 目录式列举 ==========

/** listDir 聚合结果：当前层文件 + 子目录前缀 */
export interface S3DirListing {
  /** 当前层文件（不含子目录内对象） */
  files: S3FileInfo[]
  /** 子目录前缀（以 / 结尾，如 "photos/2026/"） */
  folders: string[]
}

export interface S3ListDirOptions {
  maxPages?: number
  /** 达到页上限/续传令牌异常时是否抛错；默认抛错，避免把部分结果用于删除等写操作 */
  failOnIncomplete?: boolean
  signal?: AbortSignal
}

/**
 * 服务端**明确不支持** delimiter 的降级信号（405/501 或 XML Code 为方法集类错误）。
 *
 * 只有这类错误才应触发「客户端全量聚合」降级；403/404/超时/断网等普通失败必须
 * 原样冒泡 —— 否则一次网络抖动就会被误判为能力缺陷，并把降级路径永久钉住。
 */
export class DelimiterUnsupportedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "DelimiterUnsupportedError"
  }
}

/**
 * 目录式列举：ListObjects V1 + delimiter=/，仅返回 prefix 直接子层的文件与子目录
 * （沿用 V1 规避 OpenList/Alist 等代理对 V2 的兼容风险），marker 自动翻页聚合
 */
export async function listDir(client: S3Client, prefix: string, options: S3ListDirOptions = {}): Promise<S3DirListing> {
  const files: S3FileInfo[] = []
  const folderSet = new Set<string>()
  const maxPages = options.maxPages ?? MAX_LIST_PAGES
  const failOnIncomplete = options.failOnIncomplete !== false
  const seenMarkers = new Set<string>()
  let marker = ""

  for (let page = 0; ; page++) {
    if (options.signal?.aborted) { throw createAbortError() }
    if (page >= maxPages) {
      const message = `S3 list directory exceeded ${maxPages} pages`
      if (!failOnIncomplete) {
        console.warn(`[S3] ${message}，返回已收集的 ${files.length} 条（结果可能不完整）`)
        return { files, folders: [...folderSet] }
      }
      throw new S3ListingIncompleteError(message)
    }
    let query = `delimiter=${encodeURIComponent("/")}&max-keys=1000&prefix=${encodeURIComponent(prefix)}`
    if (marker) {
      query += `&marker=${encodeURIComponent(marker)}`
    }

    const response = await client.sendRequest("GET", "", query, { signal: options.signal })
    if (!response.ok) {
      const body = await response.text()
      const message = formatS3Error(response, body, "S3 list directory")
      // 只有「明确不支持 delimiter」才升级为专用错误，供调用方降级；其余错误原样抛出
      throw isS3MethodUnsupported(response.status, body, ["InvalidArgument", "NotSupported"])
        ? new DelimiterUnsupportedError(message)
        : new S3HttpError(message, response.status)
    }

    const { files: pageFiles, folders, isTruncated, nextMarker } = parseListDirXml(await response.text())
    // 过滤当前目录自身的占位对象（key 与 prefix 相同，通常为 0 字节文件夹标记）
    files.push(...pageFiles.filter((f) => f.key !== prefix))
    for (const folder of folders) {
      // 归一化为以 / 结尾：部分非标准后端返回的 CommonPrefix 缺尾斜杠，
      // 会导致目录 key/currentPrefix 无斜杠 → 上传 key 拼接错乱、列举误命中同名前缀文件
      const normalized = folder.endsWith("/") ? folder : `${folder}/`
      // 过滤后端回显的当前目录自身与不属于本层的异常前缀（OpenList/Alist 等代理会回显 prefix 自身导致目录自嵌套）
      if (normalized === prefix || !normalized.startsWith(prefix)) { continue }
      folderSet.add(normalized)
    }

    if (!isTruncated) {
      return { files, folders: [...folderSet] }
    }
    if (!nextMarker) {
      const message = "S3 list directory reported truncation without a continuation marker"
      if (!failOnIncomplete) {
        console.warn(`[S3] ${message}，返回已收集的 ${files.length} 条（结果可能不完整）`)
        return { files, folders: [...folderSet] }
      }
      throw new S3ListingIncompleteError(message)
    }
    if (seenMarkers.has(nextMarker)) {
      throw new S3ListingIncompleteError("S3 list directory returned a repeated continuation marker")
    }
    seenMarkers.add(nextMarker)
    marker = nextMarker
  }
}

export interface S3ListDirAdaptiveOptions extends S3ListDirOptions {
  /** 调用方已确认该端点不支持 delimiter，直接走全量列举 */
  delimiterUnsupported?: boolean
}

export interface S3AdaptiveDirListing {
  listing: S3DirListing
  delimiterUnsupported: boolean
}

/**
 * 目录式列举的统一入口：delimiter 正常时按层列举；服务端明确不支持时降级为
 * 全量列举（由调用方 normalizeListing 聚合）。主列表与移动/复制目标选择弹窗共用，
 * 避免两处各自维护一套降级逻辑（目标选择弹窗曾因此直接报错、无法选目录）。
 */
export async function listDirAdaptive(
  client: S3Client,
  prefix: string,
  options: S3ListDirAdaptiveOptions = {},
): Promise<S3AdaptiveDirListing> {
  if (!options.delimiterUnsupported) {
    try {
      return { listing: await listDir(client, prefix, options), delimiterUnsupported: false }
    } catch (err) {
      if (!(err instanceof DelimiterUnsupportedError)) { throw err }
      console.warn(
        "[S3] 服务端不支持 delimiter，降级为全量聚合:",
        err instanceof Error ? err.message : String(err),
      )
    }
  }
  const files = await client.list(prefix, {
    failOnIncomplete: options.failOnIncomplete !== false,
    maxPages: options.maxPages,
    signal: options.signal,
  })
  return { listing: { files, folders: [] }, delimiterUnsupported: true }
}

// ========== 对象复制 ==========

/**
 * 服务端复制对象（PUT + x-amz-copy-source 头）
 * 复制源必须与签名路径同规则编码（encodeCopySource 复用 encodeKeyPath），
 * 且该头进入 SigV4 签名头集合，否则中文/空格 key 触发 403 SignatureDoesNotMatch
 */
export async function copyObject(client: S3Client, srcKey: string, destKey: string): Promise<void> {
  const response = await client.sendRequest("PUT", destKey, "", {
    extraHeaders: { "x-amz-copy-source": client.encodeCopySource(srcKey) },
  })

  if (!response.ok) {
    const body = await response.text()
    throw new S3HttpError(formatS3Error(response, body, "S3 copy object"), response.status)
  }
  // CopyObject 的错误可能藏在 200 响应体中（AWS 已知行为：连接保活时先回 200 再在 body 报错）
  const text = await response.text()
  if (text && /<Error>/.test(text) && !/<CopyObjectResult/.test(text)) {
    throw new Error(`S3 copy object failed: ${parseS3Error(text)}`)
  }
}

// ========== 文件夹占位对象 ==========

/**
 * 创建文件夹（PUT 0 字节、key 以 / 结尾的占位对象，S3 通行约定）
 */
export async function createFolder(client: S3Client, folderPrefix: string): Promise<void> {
  const key = folderPrefix.endsWith("/") ? folderPrefix : `${folderPrefix}/`
  const response = await client.sendRequest("PUT", key, "", { body: Buffer.alloc(0) })

  if (!response.ok) {
    const body = await response.text()
    throw new Error(formatS3Error(response, body, "S3 create folder"))
  }
}
