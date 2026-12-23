/**
 * S3 批量对象操作（共享层）
 *
 * 当前提供 DeleteObjects：一次请求最多删除 1000 个 key，显著降低逐对象 DELETE
 * 的签名与网络开销。服务端明确不支持该 API 时由调用方回退单对象删除；鉴权、
 * 网络等普通失败不得被误判为“不支持批量 API”。
 */
import type { S3Client } from "./s3Client"
import { NonRetryableError } from "./concurrency"
import {
  MAX_DELETE_OBJECTS_KEYS,
  buildDeleteObjectsBody,
  formatS3Error,
  md5Base64,
  parseDeleteObjectsXml,
  S3HttpError,
} from "./s3Protocol"
import type { DeleteObjectError } from "./s3Protocol"

/** DeleteObjects 能力不被服务端支持（调用方可回退单对象删除） */
export class DeleteObjectsUnsupportedError extends NonRetryableError {
  constructor(message: string) {
    super(message)
    this.name = "DeleteObjectsUnsupportedError"
  }
}

/** 不支持 DeleteObjects 的客户端缓存（WeakSet 避免长会话泄漏） */
const batchUnsupportedClients = new WeakSet<S3Client>()

function isBatchUnsupported(status: number, xml: string): boolean {
  if (status === 405 || status === 501) { return true }
  return /<Code>(NotImplemented|MethodNotAllowed|UnsupportedOperation|NotSupported)<\/Code>/.test(xml)
}

/** 该客户端是否已确认不支持 DeleteObjects */
export function isDeleteObjectsUnsupported(client: S3Client): boolean {
  return batchUnsupportedClients.has(client)
}

export interface DeleteObjectsBatchResult {
  /** 服务端逐 key 返回的失败项 */
  failed: DeleteObjectError[]
}

/**
 * 批量删除一组 key（最多 1000 个）。
 * - 只把明确的“方法不支持”升级为 DeleteObjectsUnsupportedError，并缓存到该客户端；
 * - HTTP 200 也逐 key 检查 <Error>，不能仅凭状态码判成功；
 * - 整批错误（错误块没有 Key）抛 S3HttpError/普通 Error，交调用方按可重试分类处理。
 */
export async function deleteObjectsBatch(
  client: S3Client,
  keys: string[],
  signal?: AbortSignal,
): Promise<DeleteObjectsBatchResult> {
  if (keys.length === 0) { return { failed: [] } }
  if (keys.length > MAX_DELETE_OBJECTS_KEYS) {
    throw new Error(`S3 delete objects accepts at most ${MAX_DELETE_OBJECTS_KEYS} keys per request`)
  }
  if (batchUnsupportedClients.has(client)) {
    throw new DeleteObjectsUnsupportedError("S3 DeleteObjects is not supported by this endpoint")
  }

  const body = buildDeleteObjectsBody(keys)
  // DeleteObjects 是 POST /?delete（不是 DELETE ?delete）
  const response = await client.sendRequest("POST", "", "delete=", {
    body: Buffer.from(body, "utf-8"),
    extraHeaders: {
      "content-md5": md5Base64(body),
      "content-type": "application/xml",
    },
    signal,
  })
  const xml = await response.text()
  if (!response.ok) {
    const message = formatS3Error(response, xml, "S3 delete objects")
    if (isBatchUnsupported(response.status, xml)) {
      batchUnsupportedClients.add(client)
      throw new DeleteObjectsUnsupportedError(message)
    }
    throw new S3HttpError(message, response.status)
  }

  const { errors } = parseDeleteObjectsXml(xml)
  const wholeBatchError = errors.find((error) => !error.key)
  if (wholeBatchError) {
    throw new Error(`S3 delete objects failed: ${wholeBatchError.code}: ${wholeBatchError.message}`)
  }
  return { failed: errors }
}
