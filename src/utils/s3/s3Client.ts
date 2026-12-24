/**
 * S3 兼容存储客户端（共享层）
 *
 * 使用 AWS Signature V4 签名算法，通过 Node.js http/https 模块直接签名并发送请求。
 * 不依赖任何外部 SDK，支持所有 S3 兼容存储（MinIO、Ceph、LocalStack 等）。
 * 签名/XML 解析等纯函数实现位于 ./s3Protocol；目录列举/复制等扩展操作位于 ./s3ObjectOps。
 * 从 s3Backup/types/s3Client.ts 提升，供多个功能模块共用。
 *
 * 支持操作：HeadBucket(测试连接)、PutObject(上传Buffer)、GetObject(流式下载/读文本)、
 * ListObjects(自动翻页列举)、DeleteObject(删除)
 */
import type { S3ClientConfig, S3FileInfo, S3TestResult } from "./types"
import { DEFAULT_UPLOAD_TIMEOUT_SEC, MSG_DESKTOP_ONLY } from "./types"
import { getNodeModules, getNodeHttp } from "@/utils/nodeModules"
import { getErrorMessage } from "@/utils/stringUtils"
import {
  sha256Hex, amzDate, dateStamp, sortQueryString, signRequest,
  parseListObjectsXml, parseS3Error, formatS3Error, writeBodyInChunks,
  S3HttpError,
} from "./s3Protocol"
import type { NodeResponse } from "./s3Protocol"

// ========== 模块常量 ==========

/** ListObjects 自动翻页的防御性上限（100 页 × 1000 = 10 万对象） */
export const MAX_LIST_PAGES = 100

/** 列举达到页上限但服务端仍表示有后续页：结果不完整，写操作必须停止 */
export class S3ListingIncompleteError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "S3ListingIncompleteError"
  }
}

/** 统一取消错误（name=AbortError，重试器不会重试） */
export function createAbortError(): Error {
  const error = new Error("S3 operation cancelled")
  error.name = "AbortError"
  return error
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) { throw createAbortError() }
}

/** 单页 ListObjects 结果 */
export interface S3ListPage {
  files: S3FileInfo[]
  isTruncated: boolean
  nextMarker: string
}

/** 列举选项：默认保留旧行为（达到上限返回部分并告警），文件管理器显式要求 failOnIncomplete */
export interface S3ListOptions {
  maxPages?: number
  failOnIncomplete?: boolean
  signal?: AbortSignal
}

/** 分页结果必须提供的最小边界信息（供通用翻页器判断是否继续） */
export interface S3PageBoundary {
  isTruncated: boolean
  nextMarker: string
}

export interface S3PageIteratorOptions {
  maxPages?: number
  signal?: AbortSignal
  /** 错误信息中的操作标签，如 "S3 list objects" */
  label?: string
}

/**
 * 通用 ListObjects 翻页器：页上限、续传令牌去重、缺失 marker、取消检查只实现一次。
 * 不负责解析 XML 或聚合条目，由调用方提供 fetchPage(marker, signal)。
 */
export async function* iterateS3ListPages<T extends S3PageBoundary>(
  fetchPage: (marker: string, signal?: AbortSignal) => Promise<T>,
  options: S3PageIteratorOptions = {},
): AsyncGenerator<T> {
  const maxPages = options.maxPages ?? MAX_LIST_PAGES
  const label = options.label ?? "S3 list"
  const seenMarkers = new Set<string>()
  let marker = ""
  let pages = 0
  while (true) {
    throwIfAborted(options.signal)
    if (pages >= maxPages) {
      throw new S3ListingIncompleteError(`${label} exceeded ${maxPages} pages`)
    }
    const page = await fetchPage(marker, options.signal)
    pages++
    yield page
    if (!page.isTruncated) { return }
    if (!page.nextMarker) {
      throw new S3ListingIncompleteError(`${label} reported truncation without a continuation marker`)
    }
    if (seenMarkers.has(page.nextMarker)) {
      throw new S3ListingIncompleteError(`${label} returned a repeated continuation marker`)
    }
    seenMarkers.add(page.nextMarker)
    marker = page.nextMarker
  }
}

// ========== 工具函数 ==========

/** 获取 fs/path 模块（fs 为 promises API，fsRaw 供 createWriteStream 流式写盘用） */
function requireFsPath() {
  const node = getNodeModules()
  if (!node) throw new Error(MSG_DESKTOP_ONLY)
  return {
    fs: node.fs.promises,
    fsRaw: node.fs,
    path: node.path,
  }
}

/** 拼接失败细节（去空、去重）：连接测试需同时保留 HeadBucket 与 ListObjects 两条路径的诊断信息 */
function joinDetail(...parts: Array<string | undefined>): string | undefined {
  const list = [...new Set(parts.filter((p): p is string => Boolean(p)))]
  return list.length > 0 ? list.join(" | ") : undefined
}

// ========== 连接测试文案组装（共享层零内置文案） ==========

/**
 * 连接测试文案模板：由调用方用自身 i18n 填充。
 * `bucketMissing` 需含 `{bucket}` 占位符，`httpFailed` 需含 `{status}`，`exception` 需含 `{detail}`。
 */
export interface S3TestTexts {
  connected: string
  connectedViaList: string
  authFailed: string
  bucketMissing: string
  httpFailed: string
  exception: string
}

/** 按结果码组装连接测试展示文案（技术细节追加在后，不掩盖状态语义） */
export function composeS3TestMessage(result: S3TestResult, texts: S3TestTexts): string {
  switch (result.code) {
    case "connected":
      return texts.connected
    case "connectedViaList":
      return texts.connectedViaList
    case "authFailed":
      return result.detail ? `${texts.authFailed}: ${result.detail}` : texts.authFailed
    case "bucketMissing":
      return texts.bucketMissing.replace("{bucket}", result.detail ?? "")
    case "httpFailed":
      return texts.httpFailed.replace("{status}", String(result.status ?? "?"))
    case "exception":
      return texts.exception.replace("{detail}", result.detail ?? "")
    default:
      // 兜底：新增结果码但未补文案时，至少把原始码暴露出来便于定位
      return result.code
  }
}

// ========== S3Client 类 ==========

export class S3Client {
  private config: S3ClientConfig

  constructor(config: S3ClientConfig) {
    this.config = { ...config }
    // 确保 endpoint 不包含协议前缀
    this.config.endpoint = this.normalizeEndpoint(config.endpoint)
  }

  // ========== 公开 API ==========

  /**
   * 测试连接
   *
   * 先尝试 HeadBucket，若失败则回退为 ListObjects（OpenList/Alist 等代理通常不支持 HEAD）。
   * 返回结构化结果（零文案），展示文本由调用方按自身 i18n 经 `composeS3TestMessage` 组装。
   */
  async testConnection(): Promise<S3TestResult> {
    try {
      // 第一步：尝试 HeadBucket
      const headResult = await this.tryHeadBucket()
      if (headResult.success) { return headResult }

      // 第二步：降级为 ListObjects（OpenList 等代理通常只支持 GET/PUT）
      const listResult = await this.tryListObjects()
      if (listResult.success) { return listResult }

      // 两个都失败：以 HeadBucket 的失败原因为主，附带 ListObjects 细节便于诊断
      return {
        ...headResult,
        detail: joinDetail(headResult.detail, listResult.detail),
      }
    } catch (err: unknown) {
      return { success: false, code: "exception", detail: getErrorMessage(err) }
    }
  }

  /** HeadBucket 测试 */
  private async tryHeadBucket(): Promise<S3TestResult> {
    try {
      const response = await this.request("HEAD", this.buildUri(""), "", this.buildUrl(""), null)

      if (response.ok) {
        return { success: true, code: "connected" }
      }

      if (response.status === 403) {
        return { success: false, code: "authFailed" }
      }
      if (response.status === 404) {
        return { success: false, code: "bucketMissing", detail: this.config.bucket }
      }
      return { success: false, code: "httpFailed", status: response.status }
    } catch (err: unknown) {
      return { success: false, code: "exception", detail: getErrorMessage(err) }
    }
  }

  /** ListObjects 测试（HeadBucket 不可用时的降级方案） */
  private async tryListObjects(): Promise<S3TestResult> {
    try {
      // 连接测试只验证桶可读；目录前缀属于各功能自己的范围，不能决定连接是否可用
      const query = "max-keys=1"
      // 签名用 buildUri("")：path-style → /bucket/, virtual-host → /
      const response = await this.request("GET", this.buildUri(""), query, this.buildUrl(""), null)

      if (response.ok) {
        return { success: true, code: "connectedViaList" }
      }

      if (response.status === 403) {
        // 服务端错误码/描述语言无关，直接作为技术细节回传给调用方
        const errMsg = parseS3Error(await response.text(), response.status)
        return { success: false, code: "authFailed", detail: errMsg }
      }
      return { success: false, code: "httpFailed", status: response.status }
    } catch (err: unknown) {
      return { success: false, code: "exception", detail: getErrorMessage(err) }
    }
  }

  /**
   * 直接上传 Buffer 内容到 S3（跳过本地文件读写；onProgress 上报字节级发送进度）
   * 已知限制：整包 Buffer 驻留内存；流式上传需 UNSIGNED-PAYLOAD 签名 + 调用方哈希计算重构，留待后续优化
   */
  async uploadBuffer(
    buffer: Buffer,
    key: string,
    onProgress?: (sent: number, total: number) => void,
    signal?: AbortSignal,
  ): Promise<void> {
    const url = this.buildUrl(key)
    const response = await this.request("PUT", this.buildUri(key), "", url, buffer, onProgress, undefined, undefined, undefined, signal)

    if (!response.ok) {
      const body = await response.text()
      throw new S3HttpError(formatS3Error(response, body, "S3 upload"), response.status)
    }
  }

  /**
   * 下载文件到本地（响应体流式写盘，避免大备份整包驻留内存）
   * @param onProgress 已接收/总字节数回调（total 取自 Content-Length，缺失时为 0），用于进度展示
   */
  async download(
    key: string,
    localPath: string,
    onProgress?: (received: number, total: number) => void,
    signal?: AbortSignal,
    options: { ensureDir?: boolean } = {},
  ): Promise<void> {
    const { fs, path } = requireFsPath()
    // 批量下载可由调用方预建唯一目录并关闭逐文件 mkdir；单文件/备份调用保持默认自建
    if (options.ensureDir !== false) {
      await fs.mkdir(path.dirname(localPath), { recursive: true })
    }

    const url = this.buildUrl(key)
    // 先写同目录临时文件：响应被截断/写盘失败时不能留下可被当作有效备份的最终文件
    const tempPath = `${localPath}.s3part-${Date.now()}-${Math.random().toString(36).slice(2)}`
    try {
      const response = await this.request("GET", this.buildUri(key), "", url, null, undefined, tempPath, undefined, onProgress, signal)
      if (!response.ok) {
        const body = await response.text()
        throw new S3HttpError(formatS3Error(response, body, "S3 download"), response.status)
      }
      await fs.rename(tempPath, localPath)
    } catch (err) {
      await fs.unlink(tempPath).catch(() => { /* 临时文件可能尚未创建 */ })
      throw err
    }
  }

  /** 读取对象文本内容（404 返回 null，供 manifest / 小配置文件等读取使用） */
  async getObjectText(key: string): Promise<string | null> {
    const url = this.buildUrl(key)
    const response = await this.request("GET", this.buildUri(key), "", url, null)

    if (response.status === 404) { return null }
    if (!response.ok) {
      const body = await response.text()
      throw new S3HttpError(formatS3Error(response, body, "S3 get object"), response.status)
    }

    return response.text()
  }

  /** 读取对象元信息（不存在返回 null；用于分片 Complete 响应丢失后的结果核验） */
  async headObject(key: string, signal?: AbortSignal): Promise<{ size: number, etag: string } | null> {
    const response = await this.sendRequest("HEAD", key, "", { signal })
    if (response.status === 404) { return null }
    if (!response.ok) {
      throw new S3HttpError(`S3 head object failed: HTTP ${response.status}`, response.status)
    }
    return {
      size: Number(response.headers?.["content-length"]) || 0,
      etag: String(response.headers?.["etag"] ?? "").replace(/^"|"$/g, ""),
    }
  }

  /** 拉取 ListObjects 单页（不自动翻页；供分页/流式消费方使用） */
  async listPage(prefix: string, marker = "", signal?: AbortSignal): Promise<S3ListPage> {
    throwIfAborted(signal)
    let query = `prefix=${encodeURIComponent(prefix)}&max-keys=1000`
    if (marker) {
      query += `&marker=${encodeURIComponent(marker)}`
    }
    const response = await this.request("GET", this.buildUri(""), query, this.buildUrl(""), null, undefined, undefined, undefined, undefined, signal)
    if (!response.ok) {
      const body = await response.text()
      throw new S3HttpError(formatS3Error(response, body, "S3 list objects"), response.status)
    }
    return parseListObjectsXml(await response.text())
  }

  /**
   * 按页产出 ListObjects 结果。
   * 页上限只约束单次列举的防御性边界；达到上限时抛 S3ListingIncompleteError，
   * 调用方不得把已收集的部分结果用于删除/移动等破坏性操作。
   */
  async *listPages(prefix: string, options: S3ListOptions = {}): AsyncGenerator<S3ListPage> {
    const fetchPage = (marker: string, signal?: AbortSignal): Promise<S3ListPage> =>
      this.listPage(prefix, marker, signal)
    for await (const page of iterateS3ListPages(fetchPage, {
      maxPages: options.maxPages,
      signal: options.signal,
      label: "S3 list objects",
    })) {
      yield page
    }
  }

  /** 列举指定前缀的全部文件（IsTruncated 时按 marker 自动翻页） */
  async list(prefix: string, options: S3ListOptions = {}): Promise<S3FileInfo[]> {
    const all: S3FileInfo[] = []
    try {
      for await (const page of this.listPages(prefix, options)) {
        all.push(...page.files)
      }
    } catch (err) {
      if (err instanceof S3ListingIncompleteError && !options.failOnIncomplete) {
        console.warn(`[S3] ${err.message}，返回已收集的 ${all.length} 条（结果可能不完整）`)
        return all
      }
      throw err
    }
    return all
  }

  /** 删除文件 */
  async delete(key: string, signal?: AbortSignal): Promise<void> {
    const url = this.buildUrl(key)
    const response = await this.request("DELETE", this.buildUri(key), "", url, null, undefined, undefined, undefined, undefined, signal)

    if (!response.ok && response.status !== 204) {
      const body = await response.text()
      throw new S3HttpError(formatS3Error(response, body, "S3 delete object"), response.status)
    }
  }

  // ========== 扩展操作委托入口 ==========

  /**
   * 受控请求入口（供 ./s3ObjectOps、./s3Multipart 的扩展操作使用，避免主类膨胀突破行数阈值）
   * extraHeaders 的 key 会转小写并加入 SigV4 签名头集合；
   * onProgress 透传给请求体分块写入（Multipart UploadPart 逐片上报用，256KB 粒度平滑进度）
   */
  sendRequest(
    method: string,
    key: string,
    queryString: string,
    opts?: {
      body?: Buffer | null
      extraHeaders?: Record<string, string>
      onProgress?: (sent: number, total: number) => void
      signal?: AbortSignal
    },
  ): Promise<NodeResponse> {
    return this.request(
      method, this.buildUri(key), queryString, this.buildUrl(key),
      opts?.body ?? null, opts?.onProgress, undefined, opts?.extraHeaders, undefined, opts?.signal,
    )
  }

  /**
   * 构建 x-amz-copy-source 头的值（/bucket/编码后的key）
   * 编码必须与 buildUri 完全一致（RFC 3986 分段编码），否则中文/空格 key 触发 403 SignatureDoesNotMatch
   */
  encodeCopySource(key: string): string {
    return `/${this.config.bucket}/${this.encodeKeyPath(this.normKey(key))}`
  }

  // ========== 私有方法 ==========

  /** 标准化 S3 key：去除首部斜杠 */
  private normKey(key: string): string {
    return key.replace(/^\/+/, "")
  }

  /** 构建请求 URL（不含查询串；查询串以 request() 的 queryString 参数为单一来源统一拼接） */
  private buildUrl(key: string): string {
    const safeKey = this.normKey(key)
    const protocol = this.config.useSSL ? "https" : "http"
    const encodedKey = this.encodeKeyPath(safeKey)
    const host = this.config.pathStyle
      ? `${this.config.endpoint}/${this.config.bucket}`
      : `${this.config.bucket}.${this.config.endpoint}`
    return `${protocol}://${host}/${encodedKey}`
  }

  /**
   * 按 SigV4 规则编码对象 key 路径（RFC 3986，保留段间 /）
   * encodeURIComponent 遗漏的 !'()* 一并补编，与 AWS SDK 的 uriEscapePath 行为一致
   */
  private encodeKeyPath(key: string): string {
    return key
      .split("/")
      .map((seg) => encodeURIComponent(seg).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`))
      .join("/")
  }

  /**
   * 构建请求 URI (用于签名)
   * 必须与 buildUrl 的路径编码完全一致：canonical URI 与线上请求 path 编码不一致时，
   * 含中文/空格的 key 会触发 403 SignatureDoesNotMatch（纯 ASCII key 编码前后相同故不受影响）
   */
  private buildUri(key: string): string {
    const encodedKey = this.encodeKeyPath(this.normKey(key))
    if (this.config.pathStyle) {
      return `/${this.config.bucket}/${encodedKey}`.replace(/\/+/g, "/")
    }
    return `/${encodedKey}`.replace(/\/+/g, "/")
  }

  /**
   * 执行带 AWS SigV4 签名的 HTTP 请求（使用 Node.js http/https 模块，绕过浏览器 Mixed Content 限制）
   * @param saveToPath 提供时 2xx 响应体直接流式写入该本地文件（错误响应仍缓冲以解析错误 XML）
   * @param extraHeaders 额外请求头（key 转小写后进入 SigV4 签名头集合，如 x-amz-copy-source）
   * @param onDownloadProgress 接收体字节进度（仅 saveToPath 流式下载分支生效，供进度条使用）
   */
  private async request(
    method: string,
    uri: string,
    queryString: string,
    url: string,
    body: Buffer | null,
    onProgress?: (sent: number, total: number) => void,
    saveToPath?: string,
    extraHeaders?: Record<string, string>,
    onDownloadProgress?: (received: number, total: number) => void,
    signal?: AbortSignal,
  ): Promise<NodeResponse> {
    const now = new Date()
    const amzDateStr = amzDate(now)
    const dateStampStr = dateStamp(now)
    // 无 body 的请求使用 UNSIGNED-PAYLOAD（许多 S3 兼容服务不认空体 SHA256）
    const payloadHashValue = body === null ? "UNSIGNED-PAYLOAD" : sha256Hex(body)

    // SigV4 canonical request 要求查询参数按字母序排列；
    // 查询串以 queryString 参数为单一来源拼接，不依赖传入 url 是否已带查询
    const sortedQuery = sortQueryString(queryString)
    const baseUrl = url.replace(/\?.*$/, "")
    const sortedUrl = sortedQuery ? `${baseUrl}?${sortedQuery}` : baseUrl

    const parsedUrl = new URL(sortedUrl)
    const hostname = parsedUrl.host

    // 构建签名所需的 headers（key 必须全小写，与 signedHeaders 一致）
    const headers: Record<string, string> = {
      "host": hostname,
      "x-amz-content-sha256": payloadHashValue,
      "x-amz-date": amzDateStr,
    }
    if (extraHeaders) {
      for (const [k, v] of Object.entries(extraHeaders)) {
        headers[k.toLowerCase()] = v
      }
    }

    // signedHeaders 按字母序（SigV4 强制要求），额外头一并进入签名
    const signedHeaders = Object.keys(headers).sort().join(";")

    const authorization = signRequest(
      method, uri, sortedQuery,
      headers, signedHeaders, payloadHashValue,
      this.config.accessKey, this.config.secretKey,
      this.config.region, amzDateStr, dateStampStr,
    )

    const reqHeaders: Record<string, string> = {
      "Authorization": authorization,
      "x-amz-content-sha256": payloadHashValue,
      "x-amz-date": amzDateStr,
      "Host": hostname,
    }
    if (extraHeaders) {
      for (const [k, v] of Object.entries(extraHeaders)) {
        reqHeaders[k.toLowerCase()] = v
      }
    }

    if (body) {
      if (!reqHeaders["Content-Type"] && !reqHeaders["content-type"]) {
        reqHeaders["Content-Type"] = "application/octet-stream"
      }
      reqHeaders["Content-Length"] = String(body.length)
    }

    const node = getNodeHttp()
    if (!node) {
      throw new Error(MSG_DESKTOP_ONLY)
    }
    const { http, https } = node
    const transport = parsedUrl.protocol === "https:" ? https : http

    const options: any = {
      method: method.toUpperCase(),
      hostname: parsedUrl.hostname,
      port: parsedUrl.port || (parsedUrl.protocol === "https:" ? 443 : 80),
      path: parsedUrl.pathname + parsedUrl.search,
      headers: reqHeaders,
    }

    // HTTPS 证书校验：仅允许自签名时跳过（MinIO/Ceph/OpenList 等自建服务常用自签名证书；
    // 旧持久化配置缺 allowSelfSigned 字段时视为允许，保持向后兼容）
    const allowSelfSigned = this.config.allowSelfSigned !== false
    if (parsedUrl.protocol === "https:" && allowSelfSigned) {
      options.rejectUnauthorized = false
    }

    return new Promise<NodeResponse>((resolve, reject) => {
      let activeReq: any = null
      let settled = false
      let cleanupAbort = (): void => {}
      const finishResolve = (value: NodeResponse): void => {
        if (settled) { return }
        settled = true
        cleanupAbort()
        resolve(value)
      }
      const finishReject = (err: unknown): void => {
        if (settled) { return }
        settled = true
        cleanupAbort()
        reject(err instanceof Error ? err : new Error(String(err)))
      }
      if (signal?.aborted) {
        finishReject(createAbortError())
        return
      }
      if (signal) {
        const onAbort = (): void => {
          const err = createAbortError()
          try { activeReq?.destroy(err) } catch { /* 请求已结束 */ }
          finishReject(err)
        }
        signal.addEventListener("abort", onAbort, { once: true })
        cleanupAbort = () => signal.removeEventListener("abort", onAbort)
      }

      const doRequest = (reqTransport: any, reqOptions: any, currentUrl: string, redirectCount: number) => {
        if (redirectCount > 5) {
          finishReject(new Error("S3 request failed: too many redirects (>5), please check the endpoint configuration"))
          return
        }
        const req = reqTransport.request(reqOptions, (res: any) => {
          const method = reqOptions.method.toUpperCase()
          const isRedirect = res.statusCode === 301 || res.statusCode === 302 || res.statusCode === 303 ||
            res.statusCode === 307 || res.statusCode === 308

          // 仅对 GET/HEAD 跟随重定向（PUT/DELETE 重定向后签名失效，应报错而非盲从）
          if (isRedirect && res.headers.location && (method === "GET" || method === "HEAD")) {
            res.resume() // 消费掉当前响应体
            const redirectUrl = new URL(res.headers.location, currentUrl)
            console.warn(`[S3] 重定向 ${res.statusCode}: ${currentUrl} → ${redirectUrl.href}`)
            const nextTransport = redirectUrl.protocol === "https:" ? https : http
            const redirectOptions: any = {
              method: reqOptions.method,
              hostname: redirectUrl.hostname,
              port: redirectUrl.port || (redirectUrl.protocol === "https:" ? 443 : 80),
              path: redirectUrl.pathname + redirectUrl.search,
              // Host 必须指向重定向目标主机；跨主机后 SigV4 签名（含 host）随之失效属预期，
              // 服务端会返回 403 SignatureDoesNotMatch，此时错误信息可正确诊断
              headers: { ...reqOptions.headers, Host: redirectUrl.host },
            }
            if (redirectUrl.protocol === "https:" && allowSelfSigned) {
              redirectOptions.rejectUnauthorized = false
            }
            doRequest(nextTransport, redirectOptions, redirectUrl.href, redirectCount + 1)
            return
          }

          // PUT/DELETE 收到重定向但不跟随 — 记录诊断信息
          if (isRedirect && res.headers.location) {
            console.warn(`[S3] ${method} 收到重定向 ${res.statusCode} → ${res.headers.location}（PUT/DELETE 不跟随重定向，签名会失效）`)
          }

          const ok = res.statusCode >= 200 && res.statusCode < 300

          // 流式下载：2xx 响应体直接写盘，不经内存缓冲（错误响应走下方缓冲逻辑以解析错误 XML）
          if (ok && saveToPath) {
            const { fs, fsRaw } = requireFsPath()
            const output = fsRaw.createWriteStream(saveToPath)
            let settled = false
            const fail = (err: Error) => {
              if (settled) return
              settled = true
              // 清理半成品文件，避免残留损坏文件被当作有效备份
              output.destroy()
              fs.unlink(saveToPath).catch(() => { /* 忽略清理失败 */ })
              finishReject(new Error(`S3 download write failed: ${err.message}`))
            }
            res.on("error", fail)
            res.on("aborted", () => fail(new Error("S3 download response aborted")))
            output.on("error", fail)
            let received = 0
            const expectedBytes = Number(res.headers["content-length"]) || 0
            output.on("finish", () => {
              if (settled) return
              if (res.complete === false) {
                fail(new Error("S3 download response ended before completion"))
                return
              }
              if (expectedBytes > 0 && received !== expectedBytes) {
                fail(new Error(`S3 download size mismatch: expected ${expectedBytes}, received ${received}`))
                return
              }
              settled = true
              finishResolve({
                ok: true,
                status: res.statusCode,
                text: async () => "",
                headers: res.headers,
              })
            })
            // 必须先 pipe 再挂计数监听：'data' 监听会让流进入 flowing 模式，
            // 若先挂监听再 pipe，pipe 接管前到达的分块会被计数却未写盘（文件损坏）。
            res.pipe(output)
            res.on("data", (chunk: Buffer) => { received += chunk.length })
            // 字节级下载进度：total 取 Content-Length（分块传输/代理未给该头时为 0，
            // 此时调用方只能按未知总量处理，不可自行猜总量）
            if (onDownloadProgress) {
              const total = expectedBytes
              res.on("data", (chunk: Buffer) => {
                onDownloadProgress(received, total)
              })
            }
            return
          }

          const chunks: Buffer[] = []
          res.on("data", (chunk: Buffer) => {
            chunks.push(chunk)
          })
          res.on("error", (err: Error) => {
            finishReject(new Error(`S3 response read failed: ${err.message}`))
          })
          res.on("end", () => {
            const responseBody = Buffer.concat(chunks)
            // if (!ok) {
            //   const allowHeader = res.headers["allow"] ? ` (Allow: ${res.headers["allow"]})` : ""
            //   const bodyPreview = responseBody.toString("utf-8").slice(0, 300)
            //   console.warn(`[S3] 请求失败 ${method} ${currentUrl} → HTTP ${res.statusCode}${allowHeader}`)
            //   if (bodyPreview) {
            //     console.warn(`[S3] 响应体: ${bodyPreview}`)
            //   }
            // }
            finishResolve({
              ok,
              status: res.statusCode,
              text: async () => responseBody.toString("utf-8"),
              headers: res.headers,
            })
          })
        })
        activeReq = req

        // 上传请求超时可配置（默认 240s，大文件上传 + 服务端处理；旧配置缺字段时回退默认值），其他请求 30s
        const configuredTimeout = this.config.uploadTimeoutSec ?? 0
        const uploadTimeoutSec = configuredTimeout > 0 ? configuredTimeout : DEFAULT_UPLOAD_TIMEOUT_SEC
        const timeoutMs = body ? uploadTimeoutSec * 1000 : 30000
        req.setTimeout(timeoutMs, () => {
          req.destroy(new Error(`Request timeout (${timeoutMs / 1000}s)`))
        })

        req.on("error", (err: any) => {
          finishReject(new Error(`S3 request failed: ${err.message}`))
        })

        if (body && onProgress) {
          // 分块写入以上报字节进度（整体 req.write 无进度回调）；writeNext 内部负责 req.end()
          writeBodyInChunks(req, body, onProgress)
        } else {
          if (body) {
            req.write(body)
          }
          req.end()
        }
      }

      doRequest(transport, options, sortedUrl, 0)
    })
  }

  /** 标准化 endpoint（确保不包含协议前缀） */
  private normalizeEndpoint(endpoint: string): string {
    return endpoint.replace(/^https?:\/\//, "").replace(/\/+$/, "")
  }
}
