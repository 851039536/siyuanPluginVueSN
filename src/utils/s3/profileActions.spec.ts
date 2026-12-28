import { afterEach, describe, expect, it, vi } from "vitest"
import { testS3Connection } from "./profileActions"
import { S3Client } from "./s3Client"
import type { S3TestTexts } from "./s3Client"
import type { S3Config } from "./types"

function config(overrides: Partial<S3Config> = {}): S3Config {
  return {
    endpoint: "http://localhost:9000",
    accessKey: "ak",
    secretKey: "sk",
    bucket: "notes",
    region: "us-east-1",
    pathStyle: true,
    useSSL: false,
    allowSelfSigned: true,
    prefix: "backup/",
    uploadTimeoutSec: 240,
    ...overrides,
  }
}

const texts: S3TestTexts = {
  connected: "connected",
  connectedViaList: "connected via list",
  authFailed: "auth failed",
  bucketMissing: 'bucket "{bucket}" missing',
  httpFailed: "http {status} failed",
  exception: "exception: {detail}",
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe("testS3Connection", () => {
  it("runs a temporary client and composes the injected success text", async () => {
    const spy = vi.spyOn(S3Client.prototype, "testConnection")
      .mockResolvedValue({ success: true, code: "connected" })

    await expect(testS3Connection(config(), texts)).resolves.toEqual({
      success: true,
      message: "connected",
    })
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.contexts[0]).toBeInstanceOf(S3Client)
  })

  it("creates a new temporary client for each call and never caches it", async () => {
    const spy = vi.spyOn(S3Client.prototype, "testConnection")
      .mockResolvedValueOnce({ success: true, code: "connectedViaList" })
      .mockResolvedValueOnce({ success: false, code: "authFailed", detail: "denied" })

    await expect(testS3Connection(config(), texts)).resolves.toEqual({
      success: true,
      message: "connected via list",
    })
    await expect(testS3Connection(config(), texts)).resolves.toEqual({
      success: false,
      message: "auth failed: denied",
    })

    expect(spy).toHaveBeenCalledTimes(2)
    const contexts = spy.mock.contexts
    expect(contexts).toHaveLength(2)
    expect(contexts[0]).toBeInstanceOf(S3Client)
    expect(contexts[1]).toBeInstanceOf(S3Client)
    expect(contexts[0]).not.toBe(contexts[1])
  })

  it("renders failure templates with bucket, status and detail from the shared result", async () => {
    vi.spyOn(S3Client.prototype, "testConnection")
      .mockResolvedValueOnce({ success: false, code: "bucketMissing", detail: "notes" })
      .mockResolvedValueOnce({ success: false, code: "httpFailed", status: 502 })
      .mockResolvedValueOnce({ success: false, code: "exception", detail: "ECONNREFUSED" })

    await expect(testS3Connection(config(), texts)).resolves.toEqual({
      success: false,
      message: 'bucket "notes" missing',
    })
    await expect(testS3Connection(config(), texts)).resolves.toEqual({
      success: false,
      message: "http 502 failed",
    })
    await expect(testS3Connection(config(), texts)).resolves.toEqual({
      success: false,
      message: "exception: ECONNREFUSED",
    })
  })

  it("uses the caller's texts instead of built-in copy", async () => {
    vi.spyOn(S3Client.prototype, "testConnection")
      .mockResolvedValue({ success: true, code: "connected" })

    await expect(testS3Connection(config(), { ...texts, connected: "S3 连接成功" }))
      .resolves.toEqual({ success: true, message: "S3 连接成功" })
  })

  it("does not swallow unexpected errors so each caller keeps its own error handling", async () => {
    vi.spyOn(S3Client.prototype, "testConnection").mockRejectedValue(new Error("boom"))
    await expect(testS3Connection(config(), texts)).rejects.toThrow("boom")
  })
})
