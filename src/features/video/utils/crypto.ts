/**
 * 视频加密/解密文件格式。
 *
 * 新格式 `.sn3`：SVG3 头 + scrypt 派生参数 + AES-256-GCM 流式密文 + 16 字节认证标签。
 * 旧 `.sn/.sn2` 只是 gzip 压缩包（无密码、无认证），仅保留读取与显式迁移能力。
 */
import type { VideoRuntime } from "./videoRuntime"
import {
  ENCRYPTED_EXTENSION,
  extensionOf,
  LEGACY_ENCRYPTED_EXTENSIONS,
} from "./videoPaths"

const MAGIC = new TextEncoder().encode("SVG3")
const FORMAT_VERSION = 1
const KDF_SCRYPT = 1
const HEADER_LENGTH = 4 + 1 + 1 + 4 + 4 + 4 + 16 + 12
const TAG_LENGTH = 16
const KEY_LENGTH = 32
const SCRYPT_N = 65536
const SCRYPT_R = 8
const SCRYPT_P = 1
const SCRYPT_MAXMEM = 256 * 1024 * 1024

export type VideoFileKind = "video" | "encrypted" | "legacy"

export interface DecryptFileOptions {
  /** 仅旧版 gzip 包使用；新格式必须提供密码。 */
  password?: string
}

/** 列表/批量操作共用：`.sn3` 为新加密格式，`.sn/.sn2` 为旧压缩包。 */
export function isNewEncryptedVideo(fileName: string): boolean {
  return extensionOf(fileName) === ENCRYPTED_EXTENSION
}

export function isLegacyCompressedVideo(fileName: string): boolean {
  return (LEGACY_ENCRYPTED_EXTENSIONS as readonly string[]).includes(extensionOf(fileName))
}

/** 是否属于需要“解密/解包”的条目（含旧格式，用于按钮显示与计数）。 */
export function isEncryptedVideo(fileName: string): boolean {
  return isNewEncryptedVideo(fileName) || isLegacyCompressedVideo(fileName)
}

export function getVideoFileKind(fileName: string): VideoFileKind {
  if (isNewEncryptedVideo(fileName)) return "encrypted"
  if (isLegacyCompressedVideo(fileName)) return "legacy"
  return "video"
}

/** 去除 `.sn3` / `.sn` / `.sn2` 后缀，得到还原后的文件名。 */
export function getOriginalFileName(encryptedFileName: string): string {
  const ext = extensionOf(encryptedFileName)
  if ((ext === ENCRYPTED_EXTENSION || (LEGACY_ENCRYPTED_EXTENSIONS as readonly string[]).includes(ext))) {
    return encryptedFileName.slice(0, -ext.length)
  }
  return encryptedFileName
}

/** 新加密文件统一使用 `.sn3` 后缀。 */
export function getEncryptedFileName(originalFileName: string): string {
  return `${originalFileName}${ENCRYPTED_EXTENSION}`
}

function normalizePassword(password: string): string {
  // 仅做 Unicode 规范化，不裁剪空格——空格可能是密码的一部分。
  return password.normalize("NFC")
}

function buildHeader(
  runtime: VideoRuntime,
  salt: Buffer,
  iv: Buffer,
  n: number = SCRYPT_N,
  r: number = SCRYPT_R,
  p: number = SCRYPT_P,
): Buffer {
  const header = Buffer.alloc(HEADER_LENGTH)
  let offset = 0
  Buffer.from(MAGIC).copy(header, offset)
  offset += MAGIC.length
  header.writeUInt8(FORMAT_VERSION, offset)
  offset += 1
  header.writeUInt8(KDF_SCRYPT, offset)
  offset += 1
  header.writeUInt32BE(n, offset)
  offset += 4
  header.writeUInt32BE(r, offset)
  offset += 4
  header.writeUInt32BE(p, offset)
  offset += 4
  salt.copy(header, offset)
  offset += salt.length
  iv.copy(header, offset)
  return header
}

interface ParsedHeader {
  n: number
  r: number
  p: number
  salt: Buffer
  iv: Buffer
}

function parseHeader(header: Buffer): ParsedHeader {
  if (header.length !== HEADER_LENGTH) throw new Error("加密文件头不完整")
  if (!header.subarray(0, MAGIC.length).equals(Buffer.from(MAGIC))) {
    throw new Error("不是受支持的加密视频格式")
  }
  if (header.readUInt8(4) !== FORMAT_VERSION || header.readUInt8(5) !== KDF_SCRYPT) {
    throw new Error("不支持的加密格式版本")
  }
  let offset = 6
  const n = header.readUInt32BE(offset)
  offset += 4
  const r = header.readUInt32BE(offset)
  offset += 4
  const p = header.readUInt32BE(offset)
  offset += 4
  // 防止篡改头部导致异常大的内存/CPU 开销
  if (n < 1024 || n > 1048576 || (n & (n - 1)) !== 0 || r < 1 || r > 32 || p < 1 || p > 16) {
    throw new Error("加密文件头参数异常")
  }
  // 拒绝会占用异常内存的 KDF 参数（正常文件使用 65536 / 8 / 1，约 64 MiB）
  if (n * r * 128 > SCRYPT_MAXMEM) {
    throw new Error("加密文件头参数异常")
  }
  const salt = header.subarray(offset, offset + 16)
  offset += 16
  const iv = header.subarray(offset, offset + 12)
  return {
    n,
    r,
    p,
    salt: Buffer.from(salt),
    iv: Buffer.from(iv),
  }
}

function deriveKey(
  runtime: VideoRuntime,
  password: string,
  parsed: Pick<ParsedHeader, "salt" | "n" | "r" | "p">,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const maxmem = Math.max(SCRYPT_MAXMEM, 128 * parsed.n * parsed.r * 2)
    runtime.crypto.scrypt(
      normalizePassword(password),
      parsed.salt,
      KEY_LENGTH,
      { N: parsed.n, r: parsed.r, p: parsed.p, maxmem },
      (error, derivedKey) => {
        if (error) reject(error)
        else resolve(derivedKey as Buffer)
      },
    )
  })
}

async function unlinkQuiet(runtime: VideoRuntime, targetPath: string): Promise<void> {
  try {
    await runtime.fs.promises.unlink(targetPath)
  } catch {
    // 清理失败不覆盖原始错误
  }
}

async function finishWritable(stream: ReturnType<VideoRuntime["fs"]["createWriteStream"]>): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error) => {
      stream.off("finish", onFinish)
      reject(error)
    }
    const onFinish = () => {
      stream.off("error", onError)
      resolve()
    }
    stream.once("error", onError)
    stream.once("finish", onFinish)
  })
}

/**
 * 流式加密单个文件到指定输出路径（该路径必须尚不存在）。
 * 任一阶段失败都会删除半成品并把错误交给调用方。
 */
export async function encryptFileContent(
  inputPath: string,
  outputPath: string,
  password: string,
  runtime: VideoRuntime,
): Promise<void> {
  if (!password) throw new Error("请输入加密密码")
  const salt = runtime.crypto.randomBytes(16)
  const iv = runtime.crypto.randomBytes(12)
  const header = buildHeader(runtime, salt, iv)
  const key = await deriveKey(runtime, password, {
    salt,
    n: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
  })
  const output = runtime.fs.createWriteStream(outputPath, { flags: "wx" })
  try {
    const cipher = runtime.crypto.createCipheriv("aes-256-gcm", key, iv)
    cipher.setAAD(header)
    output.write(header)
    const input = runtime.fs.createReadStream(inputPath)
    await runtime.pipeline(input, cipher, output, { end: false })
    const tag = cipher.getAuthTag()
    output.end(tag)
    await finishWritable(output)
  } catch (error) {
    output.destroy()
    await unlinkQuiet(runtime, outputPath)
    throw new Error(`视频加密失败: ${(error as Error).message}`)
  }
}

async function decryptNewFormat(
  inputPath: string,
  outputPath: string,
  password: string,
  runtime: VideoRuntime,
): Promise<void> {
  if (!password) throw new Error("请输入解密密码")
  const stat = await runtime.fs.promises.stat(inputPath)
  if (stat.size < HEADER_LENGTH + TAG_LENGTH) throw new Error("加密文件已截断")

  const handle = await runtime.fs.promises.open(inputPath, "r")
  const header = Buffer.alloc(HEADER_LENGTH)
  const tag = Buffer.alloc(TAG_LENGTH)
  try {
    await handle.read(header, 0, HEADER_LENGTH, 0)
    await handle.read(tag, 0, TAG_LENGTH, stat.size - TAG_LENGTH)
  } finally {
    await handle.close()
  }

  const parsed = parseHeader(header)
  const key = await deriveKey(runtime, password, parsed)
  const ciphertextLength = stat.size - HEADER_LENGTH - TAG_LENGTH
  const output = runtime.fs.createWriteStream(outputPath, { flags: "wx" })
  try {
    const decipher = runtime.crypto.createDecipheriv("aes-256-gcm", key, parsed.iv)
    decipher.setAAD(header)
    decipher.setAuthTag(tag)
    if (ciphertextLength === 0) {
      decipher.final()
      output.end()
      await finishWritable(output)
      return
    }
    const input = runtime.fs.createReadStream(inputPath, {
      start: HEADER_LENGTH,
      end: stat.size - TAG_LENGTH - 1,
    })
    await runtime.pipeline(input, decipher, output)
  } catch (error) {
    output.destroy()
    await unlinkQuiet(runtime, outputPath)
    throw new Error("解密失败：密码错误或文件已损坏")
  }
}

async function decryptLegacyGzip(
  inputPath: string,
  outputPath: string,
  runtime: VideoRuntime,
): Promise<void> {
  const handle = await runtime.fs.promises.open(inputPath, "r")
  let firstByte = 0
  try {
    const buffer = Buffer.alloc(1)
    const result = await handle.read(buffer, 0, 1, 0)
    if (result.bytesRead === 0) throw new Error("压缩文件为空")
    firstByte = buffer[0]
  } finally {
    await handle.close()
  }
  if (firstByte !== 0x01 && firstByte !== 0x02) {
    throw new Error("不是受支持的旧版压缩文件")
  }

  const output = runtime.fs.createWriteStream(outputPath, { flags: "wx" })
  try {
    // 旧格式第 1 字节是压缩层数标记，不属于 gzip 流
    const input = runtime.fs.createReadStream(inputPath, { start: 1 })
    const first = runtime.zlib.createGunzip()
    if (firstByte === 0x02) {
      const second = runtime.zlib.createGunzip()
      await runtime.pipeline(input, first, second, output)
    } else {
      await runtime.pipeline(input, first, output)
    }
  } catch {
    output.destroy()
    await unlinkQuiet(runtime, outputPath)
    throw new Error("旧版压缩文件已损坏，无法解包")
  }
}

/**
 * 解密 `.sn3` 或解包旧 `.sn/.sn2` 到输出路径。
 * 新格式密码错误、密文被改或文件截断时不会产出任何明文。
 */
export async function decryptFileContent(
  inputPath: string,
  outputPath: string,
  runtime: VideoRuntime,
  options: DecryptFileOptions = {},
): Promise<"encrypted" | "legacy"> {
  const kind = getVideoFileKind(inputPath)
  if (kind === "legacy") {
    await decryptLegacyGzip(inputPath, outputPath, runtime)
    return "legacy"
  }
  if (kind === "encrypted") {
    await decryptNewFormat(inputPath, outputPath, options.password || "", runtime)
    return "encrypted"
  }
  throw new Error("该文件不是加密或压缩视频")
}
