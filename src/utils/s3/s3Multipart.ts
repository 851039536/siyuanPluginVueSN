/**
 * S3 Multipart 分片上传编排（共享层）
 *
 * 基于 S3Client.sendRequest 与 s3Protocol 纯函数实现 CreateMultipartUpload /
 * UploadPart / CompleteMultipartUpload / AbortMultipartUpload，对外提供
 * uploadFileSmart 大文件感知入口：>100MB 自动 fd 定位读 16MB 分片上传，
 * 存储端不支持 Multipart（OpenList/Alist 等代理）时自动降级整包单 PUT。
 */
import type { S3Client } from "./s3Client"
import { createAbortError } from "./s3Client"
import { MSG_DESKTOP_ONLY, MULTIPART_MIN_SIZE, MULTIPART_PART_SIZE } from "./types"
import { getNodeModules } from "@/utils/nodeModules"
import type { MultipartPart } from "./s3Protocol"
import { buildCompleteMultipartBody, formatS3Error, parseS3Error, parseSingleTag, S3HttpError } from "./s3Protocol"
import { isRetryableError, runWithRetries } from "./concurrency"

/** Multipart 协议不被存储端支持的降级信号（initiate 阶段判定，交由调用方回退单 PUT） */
export class MultipartUnsupportedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "MultipartUnsupportedError"
  }
}

/** 已确认不支持 Multipart 的客户端：后续文件直接走整包 PUT，避免每个文件都先失败一次 initiate */
const multipartUnsupportedClients = new WeakSet<S3Client>()

/** 获取原始 fs 模块（FileHandle 定位读分片用） */
function requireFsRaw() {
  const node = getNodeModules()
  if (!node) {
    throw new Error(MSG_DESKTOP_ONLY)
  }
  return node.fs
}

/** 判定是否「协议不支持」（HTTP 405/501 或 XML Code 为 NotImplemented 等方法集类错误） */
function isMultipartUnsupported(status: number, xml: string): boolean {
  if (status === 405 || status === 501) { return true }
  return /<Code>(NotImplemented|MethodNotAllowed|UnsupportedOperation)<\/Code>/.test(xml)
}

/**
 * 初始化分片上传（POST ?uploads），返回 UploadId
 * 存储端不支持时抛 MultipartUnsupportedError（不抛普通错误，供 uploadFileSmart 判定降级）
 */
export async function initiateMultipartUpload(client: S3Client, key: string, signal?: AbortSignal): Promise<string> {
  // 查询串传 "uploads="：SigV4 canonical query 对空值参数需带 =，与服务端重算签名保持一致
  const response = await client.sendRequest("POST", key, "uploads=", { signal })
  const xml = await response.text()
  if (!response.ok) {
    const message = formatS3Error(response, xml, "S3 multipart init")
    if (isMultipartUnsupported(response.status, xml)) {
      throw new MultipartUnsupportedError(message)
    }
    throw new S3HttpError(message, response.status)
  }
  const uploadId = parseSingleTag(xml, "UploadId")
  if (!uploadId) {
    throw new Error("S3 multipart init failed: missing UploadId in response")
  }
  return uploadId
}

/**
 * 上传单个分片（PUT ?partNumber=N&uploadId=…），返回服务端 ETag
 * onProgress 以本分片为 total（sent=本片已发字节数），片内由 256KB 分块写入平滑上报
 */
export async function uploadPart(
  client: S3Client,
  key: string,
  uploadId: string,
  partNumber: number,
  body: Buffer,
  onProgress?: (sent: number, total: number) => void,
  signal?: AbortSignal,
): Promise<string> {
  const query = `partNumber=${partNumber}&uploadId=${encodeURIComponent(uploadId)}`
  const response = await client.sendRequest("PUT", key, query, { body, onProgress, signal })
  if (!response.ok) {
    const xml = await response.text()
    throw new S3HttpError(formatS3Error(response, xml, `S3 multipart part ${partNumber}`), response.status)
  }
  // ETag 优先取响应头（Node http 头 key 小写）；部分兼容实现将其放入响应体
  const headerEtag = (response.headers?.["etag"] ?? "").replace(/^"|"$/g, "")
  if (headerEtag) { return headerEtag }
  const xml = await response.text()
  const bodyEtag = parseSingleTag(xml, "ETag")
  if (bodyEtag) { return bodyEtag }
  throw new Error(`S3 multipart part ${partNumber} failed: missing ETag in response`)
}

/**
 * 完成分片上传（POST ?uploadId= + XML 分片清单）
 * 仿 copyObject 已知行为：AWS 连接保活时可能先回 200 再在 body 报内嵌 <Error>
 */
export async function completeMultipartUpload(
  client: S3Client,
  key: string,
  uploadId: string,
  parts: MultipartPart[],
  signal?: AbortSignal,
): Promise<void> {
  const body = Buffer.from(buildCompleteMultipartBody(parts), "utf-8")
  const query = `uploadId=${encodeURIComponent(uploadId)}`
  const response = await client.sendRequest("POST", key, query, { body, signal })
  const xml = await response.text()
  if (!response.ok) {
    throw new S3HttpError(formatS3Error(response, xml, "S3 multipart complete"), response.status)
  }
  if (xml && /<Error>/.test(xml) && !/<CompleteMultipartUploadResult/.test(xml)) {
    throw new Error(`S3 multipart complete failed: ${parseS3Error(xml)}`)
  }
}

/** 中止分片上传（DELETE ?uploadId=，best-effort 清理，失败仅告警） */
export async function abortMultipartUpload(client: S3Client, key: string, uploadId: string, signal?: AbortSignal): Promise<void> {
  const query = `uploadId=${encodeURIComponent(uploadId)}`
  const response = await client.sendRequest("DELETE", key, query, { signal })
  if (!response.ok && response.status !== 204) {
    const xml = await response.text()
    console.warn(`[S3] 中止分片上传失败（可忽略，服务端会按生命周期清理）: ${formatS3Error(response, xml, "S3 中止分片上传失败")}`)
  }
}

/** 单个分片上传的并发数（每片独立 Buffer；内存峰值 ≈ 单片大小 × 并发数） */
const DEFAULT_PART_CONCURRENCY = 2

export interface UploadFileMultipartOptions {
  partConcurrency?: number
  signal?: AbortSignal
}

export interface UploadFileSmartOptions extends UploadFileMultipartOptions {
  /** 超过该字节数走 Multipart；默认 MULTIPART_MIN_SIZE，文件管理器可显式调低 */
  multipartThreshold?: number
  /** 小文件单 PUT 是否在共享层内部重试；默认 false 以兼容现有调用方 */
  retry?: boolean
}

/** 分片内重试：同一 uploadId/partNumber 重发会覆盖旧分片，不会产生重复对象 */
async function uploadPartWithRetry(
  client: S3Client,
  key: string,
  uploadId: string,
  partNumber: number,
  body: Buffer,
  onProgress?: (sent: number, total: number) => void,
  signal?: AbortSignal,
): Promise<string> {
  let etag = ""
  const result = await runWithRetries(async () => {
    etag = await uploadPart(client, key, uploadId, partNumber, body, onProgress, signal)
  }, undefined, isRetryableError)
  if (!result.ok) { throw result.error }
  return etag
}

function isNoSuchUploadError(err: unknown): boolean {
  return err instanceof Error && /NoSuchUpload/.test(err.message)
}

async function readPartFully(
  fd: import("node:fs/promises").FileHandle,
  buffer: Buffer,
  position: number,
): Promise<void> {
  let offset = 0
  while (offset < buffer.length) {
    const { bytesRead } = await fd.read(buffer, offset, buffer.length - offset, position + offset)
    if (bytesRead <= 0) {
      throw new Error(`S3 multipart read failed: file ended early at offset ${position + offset}`)
    }
    offset += bytesRead
  }
}

/**
 * 分片上传编排：对 >阈值 的本地文件分片上传。
 * 每片独立 Buffer，失败只重试当前分片；仅在重试耗尽/取消/完成失败时 abort 整个会话。
 * onProgress 以文件总字节为 total，跨片累计上报。
 */
export async function uploadFileMultipart(
  client: S3Client,
  filePath: string,
  key: string,
  fileSize: number,
  onProgress?: (sent: number, total: number) => void,
  options: UploadFileMultipartOptions = {},
): Promise<void> {
  const fs = requireFsRaw()
  const partConcurrency = Math.max(1, Math.floor(options.partConcurrency ?? DEFAULT_PART_CONCURRENCY))

  let uploadId = ""
  const initResult = await runWithRetries(async () => {
    uploadId = await initiateMultipartUpload(client, key, options.signal)
  }, undefined, (err) => !(err instanceof MultipartUnsupportedError) && isRetryableError(err))
  if (!initResult.ok) { throw initResult.error }

  const controller = new AbortController()
  const onExternalAbort = (): void => { controller.abort() }
  if (options.signal?.aborted) {
    controller.abort()
  } else {
    options.signal?.addEventListener("abort", onExternalAbort, { once: true })
  }

  const totalParts = Math.ceil(fileSize / MULTIPART_PART_SIZE)
  const parts: Array<MultipartPart | undefined> = new Array(totalParts)
  const partProgress = new Map<number, number>()
  let nextIndex = 0
  let completedBytes = 0
  let lastSent = -1
  let fd: import("node:fs/promises").FileHandle | null = null

  const report = (force = false): void => {
    if (!onProgress) { return }
    let inflight = 0
    for (const sent of partProgress.values()) { inflight += sent }
    const sent = Math.min(fileSize, Math.max(lastSent, completedBytes + inflight))
    if (!force && sent === lastSent) { return }
    lastSent = sent
    onProgress(sent, fileSize)
  }

  const worker = async (): Promise<void> => {
    while (true) {
      if (controller.signal.aborted) { throw createAbortError() }
      const index = nextIndex++
      if (index >= totalParts) { return }
      const position = index * MULTIPART_PART_SIZE
      const length = Math.min(MULTIPART_PART_SIZE, fileSize - position)
      const partBuffer = Buffer.allocUnsafe(length)
      try {
        if (!fd) { throw new Error("S3 multipart upload: file handle is not open") }
        await readPartFully(fd, partBuffer, position)
        const etag = await uploadPartWithRetry(
          client, key, uploadId, index + 1, partBuffer,
          (sent) => {
            partProgress.set(index, sent)
            report()
          },
          controller.signal,
        )
        parts[index] = { partNumber: index + 1, etag }
        completedBytes += length
        partProgress.delete(index)
        report(true)
      } catch (err) {
        partProgress.delete(index)
        controller.abort()
        throw err
      }
    }
  }

  try {
    fd = await fs.promises.open(filePath, "r")
    await Promise.all(Array.from(
      { length: Math.min(partConcurrency, totalParts) },
      () => worker(),
    ))

    const completedParts = parts.filter((part): part is MultipartPart => part !== undefined)
    if (completedParts.length !== totalParts) {
      throw new Error("S3 multipart upload: not all parts were uploaded")
    }
    const completeResult = await runWithRetries(async () => {
      await completeMultipartUpload(client, key, uploadId, completedParts, controller.signal)
    }, undefined, isRetryableError)
    if (!completeResult.ok) {
      // Complete 响应丢失后重试可能返回 NoSuchUpload；HEAD 核验对象确已落盘时按成功处理，避免整文件重传
      if (isNoSuchUploadError(completeResult.error)) {
        const head = await client.headObject(key).catch(() => null)
        if (head && head.size === fileSize) { return }
      }
      throw completeResult.error
    }
  } catch (err) {
    controller.abort()
    await abortMultipartUpload(client, key, uploadId).catch(() => { /* best-effort 清理 */ })
    throw err
  } finally {
    options.signal?.removeEventListener("abort", onExternalAbort)
    await fd?.close().catch(() => { /* 关闭失败可忽略 */ })
  }
}

async function uploadWholeFile(
  client: S3Client,
  filePath: string,
  key: string,
  onProgress: ((sent: number, total: number) => void) | undefined,
  options: UploadFileSmartOptions,
): Promise<void> {
  const fs = requireFsRaw()
  const content = await fs.promises.readFile(filePath)
  const task = (): Promise<void> => client.uploadBuffer(
    content, key, onProgress ?? (() => { /* 恒传回调使分块写入生效 */ }), options.signal,
  )
  if (options.retry) {
    const result = await runWithRetries(task, undefined, isRetryableError)
    if (!result.ok) { throw result.error }
    return
  }
  await task()
}

/**
 * 大文件感知上传入口（s3Backup / s3FileManager 共用）。
 * 超过阈值走 Multipart（分片内重试）；存储端不支持时降级整包单 PUT。
 * 文件管理器显式传入较低阈值与 retry=true，以降低内存峰值并避免外层整文件重试。
 */
export async function uploadFileSmart(
  client: S3Client,
  filePath: string,
  key: string,
  onProgress?: (sent: number, total: number) => void,
  options: UploadFileSmartOptions = {},
): Promise<void> {
  const fs = requireFsRaw()
  const stats = await fs.promises.stat(filePath)
  const threshold = options.multipartThreshold && options.multipartThreshold > 0
    ? options.multipartThreshold
    : MULTIPART_MIN_SIZE

  if (stats.size <= threshold) {
    await uploadWholeFile(client, filePath, key, onProgress, options)
    return
  }

  if (multipartUnsupportedClients.has(client)) {
    await uploadWholeFile(client, filePath, key, onProgress, options)
    return
  }

  try {
    await uploadFileMultipart(client, filePath, key, stats.size, onProgress, options)
  } catch (err) {
    if (err instanceof MultipartUnsupportedError) {
      multipartUnsupportedClients.add(client)
      console.warn(`[S3] 大文件整体读入内存上传: ${key}（${stats.size} 字节，存储端不支持 Multipart，已降级单 PUT）`)
      await uploadWholeFile(client, filePath, key, onProgress, options)
      return
    }
    throw err
  }
}
