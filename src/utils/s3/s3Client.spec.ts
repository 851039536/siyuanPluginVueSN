import { describe, expect, it, vi } from "vitest"
import { S3Client, S3ListingIncompleteError } from "./s3Client"
import type { S3ListPage } from "./s3Client"
import type { S3FileInfo } from "./types"

function makeClient(): S3Client {
  return new S3Client({
    endpoint: "http://localhost:9000",
    accessKey: "ak",
    secretKey: "sk",
    bucket: "bucket",
    region: "us-east-1",
    pathStyle: true,
    useSSL: false,
  })
}

function file(key: string): S3FileInfo {
  return { name: key.split("/").pop() || key, key, size: 1, lastModified: "" }
}

function page(keys: string[], isTruncated: boolean, nextMarker = ""): S3ListPage {
  return { files: keys.map(file), isTruncated, nextMarker }
}

describe("S3Client 分页列举", () => {
  it("逐页产出并在 IsTruncated=false 时结束", async () => {
    const client = makeClient()
    const pages = [
      page(["a/1", "a/2"], true, "a/2"),
      page(["a/3"], false),
    ]
    let calls = 0
    client.listPage = async () => pages[calls++]

    const seen: string[] = []
    for await (const current of client.listPages("a/")) {
      seen.push(...current.files.map((item) => item.key))
    }
    expect(seen).toEqual(["a/1", "a/2", "a/3"])
    expect(calls).toBe(2)
  })

  it("达到页上限时抛 S3ListingIncompleteError，不能返回部分结果冒充完成", async () => {
    const client = makeClient()
    client.listPage = async () => page(["a/1"], true, "a/1")
    await expect(client.list("a/", { maxPages: 1, failOnIncomplete: true }))
      .rejects.toBeInstanceOf(S3ListingIncompleteError)
  })

  it("旧调用方未要求 failOnIncomplete 时仍返回已收集部分（兼容行为）", async () => {
    const client = makeClient()
    client.listPage = async () => page(["a/1"], true, "a/1")
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const result = await client.list("a/", { maxPages: 1 })
    expect(result.map((item) => item.key)).toEqual(["a/1"])
    warn.mockRestore()
  })

  it("服务端重复返回同一续传令牌时显式失败", async () => {
    const client = makeClient()
    client.listPage = async () => page(["a/1"], true, "same-marker")
    await expect(client.list("a/", { failOnIncomplete: true }))
      .rejects.toThrow(/repeated continuation marker/)
  })

  it("已取消的信号在发请求前直接拒绝", async () => {
    const client = makeClient()
    const controller = new AbortController()
    controller.abort()
    const listPage = vi.fn()
    client.listPage = listPage
    await expect(client.listPages("a/", { signal: controller.signal }).next())
      .rejects.toMatchObject({ name: "AbortError" })
    expect(listPage).not.toHaveBeenCalled()
  })
})
