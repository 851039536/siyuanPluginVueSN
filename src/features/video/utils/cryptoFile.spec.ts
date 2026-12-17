import { afterEach, beforeEach, describe, expect, it } from "vitest"
import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"
import * as crypto from "node:crypto"
import { pipeline } from "node:stream/promises"
import * as zlib from "node:zlib"
import { gzipSync } from "node:zlib"
import {
  decryptFileContent,
  encryptFileContent,
  getOriginalFileName,
  isEncryptedVideo,
  isLegacyCompressedVideo,
  isNewEncryptedVideo,
} from "./crypto"
import type { VideoRuntime } from "./videoRuntime"

const runtime = {
  fs,
  path,
  os,
  crypto,
  pipeline,
  zlib,
} as unknown as VideoRuntime

let workDir = ""

function file(name: string): string {
  return path.join(workDir, name)
}

beforeEach(() => {
  workDir = fs.mkdtempSync(path.join(os.tmpdir(), "video-crypto-spec-"))
})

afterEach(() => {
  fs.rmSync(workDir, { recursive: true, force: true })
})

describe("video encrypted file format", () => {
  it("二进制内容可往返，且不会把明文留在密文中", async () => {
    const plain = crypto.randomBytes(64 * 1024 + 17)
    const source = file("源 视频.mp4")
    const encrypted = file("源 视频.mp4.sn3")
    const restored = file("restored.mp4")
    fs.writeFileSync(source, plain)

    await encryptFileContent(source, encrypted, "密码 with space 🔒", runtime)
    const cipherBytes = fs.readFileSync(encrypted)
    expect(cipherBytes.subarray(0, 4).toString()).toBe("SVG3")
    expect(cipherBytes.includes(plain.subarray(0, 32))).toBe(false)

    await decryptFileContent(encrypted, restored, runtime, { password: "密码 with space 🔒" })
    expect(fs.readFileSync(restored).equals(plain)).toBe(true)
  })

  it("支持空文件往返", async () => {
    const source = file("empty.mp4")
    const encrypted = file("empty.mp4.sn3")
    const restored = file("empty-restored.mp4")
    fs.writeFileSync(source, Buffer.alloc(0))
    await encryptFileContent(source, encrypted, "pw", runtime)
    await decryptFileContent(encrypted, restored, runtime, { password: "pw" })
    expect(fs.statSync(restored).size).toBe(0)
  })

  it("错误密码失败并清理输出", async () => {
    const source = file("a.mp4")
    const encrypted = file("a.mp4.sn3")
    const restored = file("bad.mp4")
    fs.writeFileSync(source, Buffer.from("video-data"))
    await encryptFileContent(source, encrypted, "correct", runtime)
    await expect(decryptFileContent(encrypted, restored, runtime, { password: "wrong" }))
      .rejects.toThrow("密码错误或文件已损坏")
    expect(fs.existsSync(restored)).toBe(false)
  })

  it.each(["cipher", "tag", "header"] as const)("篡改%s会导致认证失败", async (part) => {
    const source = file("a.mp4")
    const encrypted = file("a.mp4.sn3")
    const restored = file("tampered.mp4")
    fs.writeFileSync(source, Buffer.from("video-data-1234567890"))
    await encryptFileContent(source, encrypted, "pw", runtime)
    const bytes = fs.readFileSync(encrypted)
    if (part === "header") bytes[20] ^= 0xff
    else if (part === "cipher") bytes[50] ^= 0x01
    else bytes[bytes.length - 1] ^= 0x01
    fs.writeFileSync(encrypted, bytes)
    await expect(decryptFileContent(encrypted, restored, runtime, { password: "pw" }))
      .rejects.toThrow()
    expect(fs.existsSync(restored)).toBe(false)
  })

  it("截断文件不会产出明文", async () => {
    const source = file("a.mp4")
    const encrypted = file("a.mp4.sn3")
    const restored = file("truncated.mp4")
    fs.writeFileSync(source, Buffer.from("video-data-1234567890"))
    await encryptFileContent(source, encrypted, "pw", runtime)
    fs.truncateSync(encrypted, 20)
    await expect(decryptFileContent(encrypted, restored, runtime, { password: "pw" }))
      .rejects.toThrow("已截断")
    expect(fs.existsSync(restored)).toBe(false)
  })
})

describe("legacy gzip packages", () => {
  it("按首字节 0x01/0x02 解包一层或两层 gzip", async () => {
    const plain = Buffer.from("legacy video bytes")
    const single = file("single.mp4.sn")
    const double = file("double.mp4.sn2")
    fs.writeFileSync(single, Buffer.concat([Buffer.from([0x01]), gzipSync(plain)]))
    fs.writeFileSync(double, Buffer.concat([Buffer.from([0x02]), gzipSync(gzipSync(plain))]))
    const outSingle = file("single.mp4")
    const outDouble = file("double.mp4")

    await expect(decryptFileContent(single, outSingle, runtime)).resolves.toBe("legacy")
    await expect(decryptFileContent(double, outDouble, runtime)).resolves.toBe("legacy")
    expect(fs.readFileSync(outSingle).equals(plain)).toBe(true)
    expect(fs.readFileSync(outDouble).equals(plain)).toBe(true)
  })

  it("旧格式被如实识别且不冒充新加密格式", () => {
    expect(isLegacyCompressedVideo("x.sn")).toBe(true)
    expect(isNewEncryptedVideo("x.sn")).toBe(false)
    expect(isEncryptedVideo("x.sn2")).toBe(true)
    expect(isNewEncryptedVideo("x.sn3")).toBe(true)
    expect(getOriginalFileName("x.mp4.sn3")).toBe("x.mp4")
  })
})
