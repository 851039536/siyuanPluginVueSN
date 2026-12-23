import { describe, expect, it } from "vitest"
import type { S3Client } from "./s3Client"
import {
  deleteObjectsBatch,
  DeleteObjectsUnsupportedError,
  isDeleteObjectsUnsupported,
} from "./s3BatchOps"
import { md5Base64 } from "./s3Protocol"

function response(status: number, xml: string) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {},
    text: async () => xml,
  }
}

describe("deleteObjectsBatch", () => {
  it("发送 DeleteObjects 请求并逐 key 返回失败项", async () => {
    const captured: Array<{ method: string, key: string, query: string, body?: string, md5?: string }> = []
    const client = {
      sendRequest: async (method: string, key: string, query: string, opts?: any) => {
        captured.push({
          method,
          key,
          query,
          body: opts?.body?.toString("utf-8"),
          md5: opts?.extraHeaders?.["content-md5"],
        })
        return response(200, `<DeleteResult>
          <Error><Key>a&amp;b.txt</Key><Code>AccessDenied</Code><Message>Denied</Message></Error>
        </DeleteResult>`)
      },
    } as unknown as S3Client

    const result = await deleteObjectsBatch(client, ["a&b.txt", "ok.txt"])
    const request = captured[0]
    expect(request?.method).toBe("POST")
    expect(request?.key).toBe("")
    expect(request?.query).toBe("delete=")
    expect(request?.body).toContain("<Quiet>true</Quiet>")
    expect(request?.body).toContain("<Key>a&amp;b.txt</Key>")
    expect(request?.md5).toBe(md5Base64(request?.body ?? ""))
    expect(result.failed).toEqual([{ key: "a&b.txt", code: "AccessDenied", message: "Denied" }])
  })

  it("200 响应中的整批错误不能被当作成功", async () => {
    const client = {
      sendRequest: async () => response(200, "<DeleteResult><Error><Code>InternalError</Code><Message>failed</Message></Error></DeleteResult>"),
    } as unknown as S3Client
    await expect(deleteObjectsBatch(client, ["a"])).rejects.toThrow(/InternalError/)
  })

  it("405/501 明确不支持时抛专用错误并缓存到该客户端", async () => {
    const client = {
      sendRequest: async () => response(501, "<Error><Code>NotImplemented</Code><Message>no</Message></Error>"),
    } as unknown as S3Client
    await expect(deleteObjectsBatch(client, ["a"])).rejects.toBeInstanceOf(DeleteObjectsUnsupportedError)
    expect(isDeleteObjectsUnsupported(client)).toBe(true)
  })

  it("403 鉴权失败不会被误判为不支持批量 API", async () => {
    const client = {
      sendRequest: async () => response(403, "<Error><Code>AccessDenied</Code><Message>Denied</Message></Error>"),
    } as unknown as S3Client
    await expect(deleteObjectsBatch(client, ["a"])).rejects.not.toBeInstanceOf(DeleteObjectsUnsupportedError)
    expect(isDeleteObjectsUnsupported(client)).toBe(false)
  })
})
