import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import type { S3Client } from "./s3Client"
import { uploadFileMultipart, uploadFileSmart } from "./s3Multipart"

interface CallRecord {
  method: string
  query: string
  partNumber?: number
}

function okResponse(text = "", headers: Record<string, string> = {}) {
  return { ok: true, status: 200, headers, text: async () => text }
}

function errorResponse(status: number, code: string) {
  return {
    ok: false,
    status,
    headers: {},
    text: async () => `<Error><Code>${code}</Code><Message>${code}</Message></Error>`,
  }
}

const tempDirs: string[] = []

async function makeFile(content: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "s3-multipart-"))
  tempDirs.push(dir)
  const filePath = join(dir, "payload.bin")
  await writeFile(filePath, content)
  return filePath
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

describe("uploadFileMultipart", () => {
  it("分片失败只重试当前分片，不 abort 整个会话，也不重新 initiate", async () => {
    const filePath = await makeFile("0123456789")
    const calls: CallRecord[] = []
    let partAttempts = 0
    let aborted = false
    const client = {
      sendRequest: async (method: string, _key: string, query: string, opts?: any) => {
        const partNumber = /partNumber=(\d+)/.exec(query)?.[1]
        calls.push({ method, query, partNumber: partNumber ? Number(partNumber) : undefined })
        if (method === "POST" && query === "uploads=") {
          return okResponse("<InitiateMultipartUploadResult><UploadId>upload-1</UploadId></InitiateMultipartUploadResult>")
        }
        if (method === "PUT") {
          partAttempts++
          if (partAttempts === 1) { return errorResponse(500, "InternalError") }
          expect(opts?.body).toBeInstanceOf(Buffer)
          expect(opts?.body.toString("utf-8")).toBe("0123456789")
          return okResponse("", { etag: "\"etag-1\"" })
        }
        if (method === "POST" && query === "uploadId=upload-1") {
          expect(opts?.body.toString("utf-8")).toContain("<PartNumber>1</PartNumber>")
          return okResponse("<CompleteMultipartUploadResult/>")
        }
        if (method === "DELETE") { aborted = true }
        throw new Error(`unexpected request ${method} ${query}`)
      },
    } as unknown as S3Client

    const progress: number[] = []
    await uploadFileMultipart(client, filePath, "payload.bin", 10, (sent) => progress.push(sent))

    expect(partAttempts).toBe(2)
    expect(calls.filter((call) => call.query === "uploads=")).toHaveLength(1)
    expect(calls.filter((call) => call.method === "PUT").map((call) => call.partNumber)).toEqual([1, 1])
    expect(aborted).toBe(false)
    expect(progress[progress.length - 1]).toBe(10)
  })

  it("分片遇到不可重试错误时 abort 会话并上抛", async () => {
    const filePath = await makeFile("abcdefghij")
    let aborted = false
    let partAttempts = 0
    const client = {
      sendRequest: async (method: string, _key: string, query: string) => {
        if (method === "POST" && query === "uploads=") {
          return okResponse("<InitiateMultipartUploadResult><UploadId>upload-2</UploadId></InitiateMultipartUploadResult>")
        }
        if (method === "PUT") {
          partAttempts++
          return errorResponse(403, "AccessDenied")
        }
        if (method === "DELETE") {
          aborted = true
          return okResponse()
        }
        throw new Error(`unexpected request ${method} ${query}`)
      },
    } as unknown as S3Client

    await expect(uploadFileMultipart(client, filePath, "payload.bin", 10)).rejects.toThrow(/AccessDenied/)
    expect(partAttempts).toBe(1)
    expect(aborted).toBe(true)
  })
})

describe("uploadFileSmart 小文件重试", () => {
  it("retry=true 时由共享层重试整包 PUT，不依赖外层再包一层重试", async () => {
    const filePath = await makeFile("small")
    let attempts = 0
    const client = {
      uploadBuffer: async () => {
        attempts++
        if (attempts === 1) { throw new Error("temporary network error") }
      },
    } as unknown as S3Client

    await uploadFileSmart(client, filePath, "small.txt", undefined, { retry: true, multipartThreshold: 1024 })
    expect(attempts).toBe(2)
  })
})
