import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { S3Client } from "./s3Client"

const tempDirs: string[] = []

async function makeDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "s3-download-"))
  tempDirs.push(dir)
  return dir
}

function makeClient(port: number): S3Client {
  return new S3Client({
    endpoint: `127.0.0.1:${port}`,
    accessKey: "ak",
    secretKey: "sk",
    bucket: "bucket",
    region: "us-east-1",
    pathStyle: true,
    useSSL: false,
  })
}

async function withServer(
  handler: Parameters<typeof createServer>[0],
  run: (port: number) => Promise<void>,
): Promise<void> {
  const server = createServer(handler)
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  try {
    await run((server.address() as AddressInfo).port)
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

describe("S3Client.download 完整性", () => {
  it("成功时通过临时文件原子落盘，不残留 .s3part", async () => {
    const dir = await makeDir()
    const target = join(dir, "ok.bin")
    await withServer((_req, res) => {
      res.writeHead(200, { "Content-Length": "10" })
      res.end("0123456789")
    }, async (port) => {
      await makeClient(port).download("ok.bin", target)
    })
    expect(await readFile(target, "utf-8")).toBe("0123456789")
    expect(await readdir(dir)).toEqual(["ok.bin"])
  })

  it("已存在目标文件时可原子覆盖", async () => {
    const dir = await makeDir()
    const target = join(dir, "overwrite.bin")
    await writeFile(target, "old")
    await withServer((_req, res) => {
      res.writeHead(200, { "Content-Length": "3" })
      res.end("new")
    }, async (port) => {
      await makeClient(port).download("overwrite.bin", target)
    })
    expect(await readFile(target, "utf-8")).toBe("new")
    expect(await readdir(dir)).toEqual(["overwrite.bin"])
  })

  it("响应被截断时拒绝且不留下最终文件", async () => {
    const dir = await makeDir()
    const target = join(dir, "truncated.bin")
    await withServer((_req, res) => {
      res.writeHead(200, { "Content-Length": "10" })
      res.write("12345")
      setTimeout(() => res.socket?.destroy(), 20)
    }, async (port) => {
      await expect(makeClient(port).download("truncated.bin", target)).rejects.toThrow(/S3 download/)
    })
    expect(await readdir(dir)).toEqual([])
  })

  it("分块传输未给 Content-Length 时也以 res.complete 识别截断", async () => {
    const dir = await makeDir()
    const target = join(dir, "chunked-truncated.bin")
    await withServer((_req, res) => {
      res.writeHead(200, { "Transfer-Encoding": "chunked" })
      res.write("12345")
      setTimeout(() => res.socket?.destroy(), 20)
    }, async (port) => {
      await expect(makeClient(port).download("chunked-truncated.bin", target)).rejects.toThrow(/S3 download/)
    })
    expect(await readdir(dir)).toEqual([])
  })

  it("AbortSignal 中止下载时拒绝并清理临时文件", async () => {
    const dir = await makeDir()
    const target = join(dir, "slow.bin")
    const controller = new AbortController()
    await withServer((_req, res) => {
      res.writeHead(200, { "Content-Length": "10" })
      res.write("12345")
    }, async (port) => {
      const pending = makeClient(port).download("slow.bin", target, undefined, controller.signal)
      setTimeout(() => controller.abort(), 30)
      await expect(pending).rejects.toMatchObject({ name: "AbortError" })
    })
    expect(await readdir(dir)).toEqual([])
  })

  it("ensureDir=false 时由调用方负责目录，下载不再自动创建缺失父目录", async () => {
    const dir = await makeDir()
    const target = join(dir, "missing", "file.bin")
    await withServer((_req, res) => {
      res.writeHead(200, { "Content-Length": "3" })
      res.end("new")
    }, async (port) => {
      await expect(makeClient(port).download("file.bin", target, undefined, undefined, { ensureDir: false }))
        .rejects.toThrow(/S3 download/)
    })
    expect(await readdir(dir)).toEqual([])
  })
})
