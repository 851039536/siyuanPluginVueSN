/**
 * S3 协议层纯函数（共享层）
 *
 * 与 S3Client 类解耦的无状态实现：AWS SigV4 签名（哈希/HMAC/CanonicalRequest）、
 * amz 时间戳生成、ListObjects/错误响应 XML 解析（含 delimiter 目录式解析）、
 * 请求体分块写入与 NodeResponse 兼容接口定义。
 * 从 s3Backup/modules/s3Protocol.ts 提升，供多个功能模块共用。
 */
import type { S3FileInfo } from "./types"
import { MSG_DESKTOP_ONLY } from "./types"
import { getNodeCrypto } from "@/utils/nodeModules"
import { compactS3ErrorText, summarizeS3ErrorBody } from "./errorText"

// ========== 哈希 / HMAC ==========

/** 获取 crypto 模块（仅 Electron/Node.js 环境可用） */
function requireCrypto() {
  const node = getNodeCrypto()
  if (!node) {
    throw new TypeError(MSG_DESKTOP_ONLY)
  }
  return node.crypto
}

/** SHA256 哈希，返回 hex 字符串 */
export function sha256Hex(data: string | Buffer): string {
  return requireCrypto().createHash("sha256").update(data).digest("hex")
}

/** MD5 哈希，返回 base64 字符串（DeleteObjects 等请求体校验头使用） */
export function md5Base64(data: string | Buffer): string {
  return requireCrypto().createHash("md5").update(data).digest("base64")
}

/** HMAC-SHA256，返回 Buffer */
export function hmacSha256(key: Buffer | string, data: string): Buffer {
  const keyBuf = typeof key === "string" ? Buffer.from(key, "utf-8") : key
  return requireCrypto().createHmac("sha256", keyBuf).update(data).digest()
}

/** HMAC-SHA256，返回 hex 字符串 */
export function hmacSha256Hex(key: Buffer | string, data: string): string {
  return hmacSha256(key, data).toString("hex")
}

// ========== 时间 ==========

/** 数字补零（如 pad2(3) → "03"），协议层私有实现避免反向依赖功能模块 */
function pad2(n: number): string {
  return n.toString().padStart(2, "0")
}

/** 生成 ISO 8601 时间戳 (YYYYMMDDTHHMMSSZ) */
export function amzDate(d: Date): string {
  return d.toISOString().replace(/[:-]|\.\d{3}/g, "")
}

/** 生成日期戳 (YYYYMMDD) */
export function dateStamp(d: Date): string {
  return d.toISOString().slice(0, 10).replace(/-/g, "")
}

/** 将 S3 UTC ISO 时间字符串转为 UTC 时间字符串（避免 formatTime 二次转本地时区） */
export function utcToUtcString(utcIso: string): string {
  const d = new Date(utcIso)
  if (isNaN(d.getTime())) return utcIso
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}:${pad2(d.getUTCSeconds())}`
}

/**
 * 将 LastModified 的 UTC 墙钟字段按本地时区重组为 epoch 毫秒
 * OpenList/Alist 等代理返回的实为本地墙钟时间误标 Z；展示串（utcToUtcString）已按墙钟原样口径，
 * epoch 必须同口径重组，否则相对时间会比展示的绝对时间偏移一个时区（如显示"8小时后"）
 */
export function utcWallClockToLocalEpoch(utcIso: string): number {
  const d = new Date(utcIso)
  if (isNaN(d.getTime())) return NaN
  return new Date(
    d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(),
    d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(),
  ).getTime()
}

// ========== XML 解析 ==========

/** 反转义 XML 预定义实体（S3 响应中 Key 含 & < > " ' 时被转义，须还原后才能用于后续请求） */
function unescapeXml(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"")
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&")
}

/** 转义 XML 文本节点（DeleteObjects 的 Key 可能包含 & < > 等字符） */
export function escapeXmlText(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;")
}

/** ListObjects 单页解析结果 */
export interface ListObjectsPage {
  files: S3FileInfo[]
  /** 是否还有后续分页（<IsTruncated>true</IsTruncated>） */
  isTruncated: boolean
  /** 下一页起始 marker：优先 <NextMarker>，缺失时取本页最后一个 Key（V1 未开 delimiter 不返回 NextMarker） */
  nextMarker: string
}

/** 解析 S3 ListObjects XML 响应（兼容 OpenList/Alist 等非标准 S3 代理），含分页信息 */
export function parseListObjectsXml(xml: string): ListObjectsPage {
  const files: S3FileInfo[] = []
  // 按 <Contents> 块分割，逐块提取字段（兼容中间夹有 ETag/StorageClass 等额外元素）
  const blocks = xml.split(/<\/Contents>/)
  for (const block of blocks) {
    const keyMatch = /<Key>([\s\S]*?)<\/Key>/.exec(block)
    if (!keyMatch) continue
    const key = unescapeXml(keyMatch[1])
    const lastModMatch = /<LastModified>([\s\S]*?)<\/LastModified>/.exec(block)
    const sizeMatch = /<Size>(\d+)<\/Size>/.exec(block)
    // epoch 与展示串同口径：取 UTC 墙钟字段按本地时区重组（兼容代理本地时间误标 Z）
    const lastModEpoch = lastModMatch ? utcWallClockToLocalEpoch(lastModMatch[1]) : NaN
    files.push({
      name: key.split("/").pop() || key,
      key,
      size: sizeMatch ? Number.parseInt(sizeMatch[1], 10) : 0,
      lastModified: lastModMatch ? utcToUtcString(lastModMatch[1]) : "",
      timestamp: isNaN(lastModEpoch) ? undefined : lastModEpoch,
    })
  }

  const isTruncated = /<IsTruncated>\s*true\s*<\/IsTruncated>/i.test(xml)
  const nextMarkerMatch = /<NextMarker>([\s\S]*?)<\/NextMarker>/.exec(xml)
  const nextMarker = nextMarkerMatch
    ? unescapeXml(nextMarkerMatch[1])
    : (files.length > 0 ? files[files.length - 1].key : "")

  return { files, isTruncated, nextMarker }
}

/** ListObjects + delimiter 的目录式单页解析结果 */
export interface ListDirPage extends ListObjectsPage {
  /** 子目录前缀（<CommonPrefixes><Prefix>，以 / 结尾） */
  folders: string[]
}

/**
 * 解析开启 delimiter=/ 的 ListObjects XML 响应
 * 在 parseListObjectsXml 基础上额外提取 CommonPrefixes 作为子目录列表；
 * 开启 delimiter 后分页 NextMarker 可能指向 CommonPrefix，翻页逻辑由调用方处理
 */
export function parseListDirXml(xml: string): ListDirPage {
  const base = parseListObjectsXml(xml)
  const folders: string[] = []
  const re = /<CommonPrefixes>[\s\S]*?<Prefix>([\s\S]*?)<\/Prefix>[\s\S]*?<\/CommonPrefixes>/g
  let m: RegExpExecArray | null
  while ((m = re.exec(xml)) !== null) {
    folders.push(unescapeXml(m[1]))
  }
  // 开启 delimiter 时若缺 NextMarker，取最后一个 key 或最后一个 CommonPrefix 中较大者作为续传点
  let nextMarker = base.nextMarker
  if (base.isTruncated && folders.length > 0) {
    const lastFolder = folders[folders.length - 1]
    if (!nextMarker || lastFolder > nextMarker) {
      nextMarker = lastFolder
    }
  }
  return { ...base, folders, nextMarker }
}

/**
 * 解析 S3 错误响应，附带 HTTP 状态码辅助诊断。
 * 响应体可能是标准 `<Error>` XML，也可能是反代返回的整页 HTML（502 等）；
 * 没有 `<Message>` 时经 summarizeS3ErrorBody 收成一行短摘要，绝不把整页响应塞进文案。
 */
export function parseS3Error(xml: string, httpStatus?: number): string {
  const codeMatch = /<Code>([\s\S]*?)<\/Code>/.exec(xml)
  const msgMatch = /<Message>([\s\S]*?)<\/Message>/.exec(xml)
  const code = codeMatch ? compactS3ErrorText(codeMatch[1], 80) || "Unknown" : "Unknown"
  const msg = msgMatch ? compactS3ErrorText(msgMatch[1]) : summarizeS3ErrorBody(xml)
  const prefix = httpStatus !== undefined ? `[HTTP ${httpStatus}] ` : ""
  return `${prefix}${code}: ${msg}`
}

// ========== Multipart Upload XML ==========

/** Multipart 已完成分片（Complete 请求体元素）：分片号 + 服务端 ETag */
export interface MultipartPart {
  partNumber: number
  etag: string
}

/**
 * 构造 CompleteMultipartUpload 请求体 XML
 * ETag 为十六进制+引号（如 "abc123"），引号/斜杠外无 XML 特殊字符，直接内插安全
 */
export function buildCompleteMultipartBody(parts: MultipartPart[]): string {
  const inner = parts
    .map((p) => `  <Part><PartNumber>${p.partNumber}</PartNumber><ETag>${p.etag}</ETag></Part>`)
    .join("\n")
  return `<CompleteMultipartUpload>\n${inner}\n</CompleteMultipartUpload>`
}

/**
 * 解析单标签 XML 内容（如 <UploadId>xxx</UploadId>）
 * 兼容响应体中夹带其他元素/命名空间，取首个匹配并反转义
 */
export function parseSingleTag(xml: string, tag: string): string {
  const re = new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`)
  const m = re.exec(xml)
  return m ? unescapeXml(m[1]) : ""
}

// ========== DeleteObjects XML ==========

/** DeleteObjects 请求体上限（S3 单次请求最多 1000 个 key） */
export const MAX_DELETE_OBJECTS_KEYS = 1000

/** 构造 DeleteObjects 请求体（Quiet=true，只返回失败项以降低响应体积） */
export function buildDeleteObjectsBody(keys: string[]): string {
  if (keys.length === 0) {
    throw new Error("S3 delete objects requires at least one key")
  }
  if (keys.length > MAX_DELETE_OBJECTS_KEYS) {
    throw new Error(`S3 delete objects accepts at most ${MAX_DELETE_OBJECTS_KEYS} keys per request`)
  }
  const objects = keys.map((key) => `  <Object><Key>${escapeXmlText(key)}</Key></Object>`).join("\n")
  return `<Delete>\n  <Quiet>true</Quiet>\n${objects}\n</Delete>`
}

/** DeleteObjects 响应中单个失败项 */
export interface DeleteObjectError {
  key: string
  code: string
  message: string
}

/** DeleteObjects 响应解析结果（Deleted 仅在服务端未遵守 Quiet 时出现，作为兼容信息保留） */
export interface DeleteObjectsResult {
  deleted: string[]
  errors: DeleteObjectError[]
}

/**
 * 解析 DeleteObjects 响应。
 * 该接口即使 HTTP 200 也可能逐 key 返回 <Error>，调用方必须检查 errors；
 * 若出现没有 Key 的错误块（整批失败），以空 key 保留，避免被当作成功。
 */
export function parseDeleteObjectsXml(xml: string): DeleteObjectsResult {
  const deleted: string[] = []
  const errors: DeleteObjectError[] = []
  const deletedRe = /<Deleted>[\s\S]*?<Key>([\s\S]*?)<\/Key>[\s\S]*?<\/Deleted>/g
  let deletedMatch: RegExpExecArray | null
  while ((deletedMatch = deletedRe.exec(xml)) !== null) {
    deleted.push(unescapeXml(deletedMatch[1]))
  }

  const errorRe = /<Error>([\s\S]*?)<\/Error>/g
  let errorMatch: RegExpExecArray | null
  while ((errorMatch = errorRe.exec(xml)) !== null) {
    const block = errorMatch[1]
    const keyMatch = /<Key>([\s\S]*?)<\/Key>/.exec(block)
    const codeMatch = /<Code>([\s\S]*?)<\/Code>/.exec(block)
    const messageMatch = /<Message>([\s\S]*?)<\/Message>/.exec(block)
    errors.push({
      key: keyMatch ? unescapeXml(keyMatch[1]) : "",
      code: codeMatch ? compactS3ErrorText(codeMatch[1], 80) : "Unknown",
      message: messageMatch ? compactS3ErrorText(messageMatch[1]) : summarizeS3ErrorBody(block),
    })
  }
  return { deleted, errors }
}

/**
 * 格式化 S3 错误信息，附带响应头诊断（405 时显示 Allow 头）
 * 用于 upload/download/list/delete 等非 ok 响应的统一错误构造。
 * 输出保持语言中立（operation 由调用方以英文技术标签传入），供各功能模块在自身 i18n 前缀后拼接展示。
 */
export function formatS3Error(response: NodeResponse, body: string, operation: string): string {
  const errMsg = parseS3Error(body, response.status)
  let extra = ""
  if (response.status === 405 && response.headers?.["allow"]) {
    extra = ` (allowed methods: ${response.headers["allow"]})`
  }
  return `${operation}: ${errMsg}${extra}`
}

/**
 * 判定服务端是否“明确不支持某 S3 方法/参数”。
 * 405/501 或 NotImplemented 等方法集错误才可触发降级；403/404/网络错误不得误判。
 * 不同 API 的额外错误码（如 delimiter 的 InvalidArgument）由调用方通过 extraCodes 传入。
 */
export function isS3MethodUnsupported(status: number, xml: string, extraCodes: string[] = []): boolean {
  if (status === 405 || status === 501) { return true }
  const codes = [...new Set([
    "NotImplemented",
    "MethodNotAllowed",
    "UnsupportedOperation",
    ...extraCodes,
  ])]
  return new RegExp(`<Code>(?:${codes.join("|")})</Code>`).test(xml)
}

/**
 * 携带 HTTP 状态码的 S3 错误。
 *
 * 供传输重试器做「可重试判定」：5xx/429 与网络层错误可重试，明确 4xx（403 签名错、
 * 404 对象不存在等）重试不可能成功，应立即失败。仅替代裸 `new Error(formatS3Error(...))`，
 * message 不变，既有 `getErrorMessage` / 日志展示零影响。
 */
export class S3HttpError extends Error {
  /** HTTP 状态码（2xx 之外） */
  readonly status: number

  constructor(message: string, status: number) {
    super(message)
    this.name = "S3HttpError"
    this.status = status
  }
}

// ========== 查询串 ==========

/** 对 query string 参数按字母序排序（SigV4 canonical request 强制要求） */
export function sortQueryString(qs: string): string {
  if (!qs) return ""
  return qs.split("&").sort().join("&")
}

// ========== AWS Signature V4 签名实现 ==========

/**
 * 构建 AWS Signature V4 Authorization header
 *
 * 签名流程:
 *   CanonicalRequest → StringToSign → Signature → Authorization header
 */
export function signRequest(
  method: string,
  uri: string,
  queryString: string,
  headers: Record<string, string>,
  signedHeaders: string,
  payloadHashStr: string,
  accessKey: string,
  secretKey: string,
  region: string,
  amzDateStr: string,
  dateStampStr: string,
): string {
  // 1. 构建 CanonicalRequest
  const canonicalHeaders = signedHeaders
    .split(";")
    .map((h) => `${h}:${headers[h]}`)
    .join("\n")

  const canonicalRequest = [
    method.toUpperCase(),
    uri,
    queryString,
    `${canonicalHeaders}\n`,
    signedHeaders,
    payloadHashStr,
  ].join("\n")

  // 2. 构建 StringToSign
  const credentialScope = `${dateStampStr}/${region}/s3/aws4_request`
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDateStr,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join("\n")

  // 3. 计算签名密钥
  const kDate = hmacSha256(`AWS4${secretKey}`, dateStampStr)
  const kRegion = hmacSha256(kDate, region)
  const kService = hmacSha256(kRegion, "s3")
  const kSigning = hmacSha256(kService, "aws4_request")

  // 4. 计算签名
  const signature = hmacSha256Hex(kSigning, stringToSign)

  // 5. 组装 Authorization header
  return `AWS4-HMAC-SHA256 Credential=${accessKey}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`
}

// ========== 分块上传进度 ==========

/** 请求体分块写入的块大小（256KB，块间回调字节进度） */
const UPLOAD_CHUNK_SIZE = 256 * 1024

/**
 * 分块写入请求体并上报已发送字节数
 * req.write 整体写入无进度回调；分块写入 + 尊重背压（write 返回 false 时等 drain 再续写）
 * 使大文件上传期间能持续上报真实发送进度
 */
export function writeBodyInChunks(
  req: any,
  body: Buffer,
  onProgress: (sent: number, total: number) => void,
): void {
  let offset = 0
  const writeNext = (): void => {
    // 超时/错误已销毁请求时停止写入（错误由 req 的 error 监听兜底）
    if (req.destroyed) { return }
    while (offset < body.length) {
      const chunk = body.subarray(offset, offset + UPLOAD_CHUNK_SIZE)
      offset += chunk.length
      const canContinue = req.write(chunk)
      onProgress(offset, body.length)
      if (!canContinue) {
        req.once("drain", writeNext)
        return
      }
    }
    req.end()
  }
  writeNext()
}

// ========== NodeResponse 兼容接口 ==========

/**
 * Node http/https 响应的兼容接口（模拟浏览器 Response）
 *
 * S3Client 内部所有调用方（tryHeadBucket/tryListObjects/upload/uploadBuffer/
 * download/list/delete）均通过鸭子类型访问 .ok/.status/.text()，
 * 定义此接口后这些调用方零改动。
 */
export interface NodeResponse {
  ok: boolean
  status: number
  text(): Promise<string>
  /** 响应头（Node http 中 key 全小写） */
  headers?: Record<string, string>
}
