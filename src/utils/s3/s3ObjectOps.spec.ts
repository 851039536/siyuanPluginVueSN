import { describe, expect, it, vi } from "vitest"
import type { S3Client } from "./s3Client"
import { listDirAdaptive } from "./s3ObjectOps"
import type { S3FileInfo } from "./types"

function file(key: string): S3FileInfo {
  return { name: key.split("/").pop() || key, key, size: 1, lastModified: "" }
}

describe("listDirAdaptive", () => {
  it("delimiter 正常时按层返回文件与子目录", async () => {
    const client = {
      sendRequest: async () => ({
        ok: true,
        status: 200,
        headers: {},
        text: async () => `<ListBucketResult>
          <Contents><Key>p/a.txt</Key><Size>1</Size></Contents>
          <CommonPrefixes><Prefix>p/sub/</Prefix></CommonPrefixes>
          <IsTruncated>false</IsTruncated>
        </ListBucketResult>`,
      }),
    } as unknown as S3Client
    const result = await listDirAdaptive(client, "p/")
    expect(result.delimiterUnsupported).toBe(false)
    expect(result.listing.files.map((item) => item.key)).toEqual(["p/a.txt"])
    expect(result.listing.folders).toEqual(["p/sub/"])
  })

  it("明确不支持 delimiter 时降级为全量列举，并把 failOnIncomplete 透传给 client.list", async () => {
    let listOptions: unknown
    const client = {
      sendRequest: async () => ({
        ok: false,
        status: 501,
        headers: {},
        text: async () => "<Error><Code>NotImplemented</Code></Error>",
      }),
      list: async (_prefix: string, options: unknown) => {
        listOptions = options
        return [file("p/a.txt"), file("p/sub/b.txt")]
      },
    } as unknown as S3Client
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const result = await listDirAdaptive(client, "p/")
    warn.mockRestore()
    expect(result.delimiterUnsupported).toBe(true)
    expect(result.listing.folders).toEqual([])
    expect(result.listing.files).toHaveLength(2)
    expect(listOptions).toMatchObject({ failOnIncomplete: true })
  })

  it("调用方已知不支持 delimiter 时不再重复探测", async () => {
    let requests = 0
    const client = {
      sendRequest: async () => {
        requests++
        throw new Error("should not probe again")
      },
      list: async () => [file("p/a.txt")],
    } as unknown as S3Client
    const result = await listDirAdaptive(client, "p/", { delimiterUnsupported: true })
    expect(requests).toBe(0)
    expect(result.delimiterUnsupported).toBe(true)
  })
})
