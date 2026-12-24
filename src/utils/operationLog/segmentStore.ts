/**
 * 操作日志 - 按段追加的 NDJSON 存储
 *
 * 只追加，不重写已有段落；按"创建时间 + 大小 + 总大小"清理整段。文件系统通过
 * 最小接口注入，纯逻辑可在 Node 单测中验证。调用方须串行调用 load/append/clear。
 */
import type { OperationLogEntry } from "./types"
import { isOperationLogEntry } from "./sanitize"

export interface OperationLogFileSystem {
  mkdir(path: string): Promise<void>
  readDir(path: string): Promise<string[]>
  readText(path: string): Promise<string>
  appendText(path: string, text: string): Promise<void>
  statSize(path: string): Promise<number | null>
  remove(path: string): Promise<void>
}

export interface SegmentStoreLimits {
  maxSegmentBytes: number
  maxTotalBytes: number
  maxSegments: number
  maxAgeMs: number
}

export const DEFAULT_SEGMENT_LIMITS: SegmentStoreLimits = {
  maxSegmentBytes: 1024 * 1024,
  maxTotalBytes: 8 * 1024 * 1024,
  maxSegments: 8,
  maxAgeMs: 30 * 24 * 60 * 60 * 1000,
}

export interface LoadedSegment {
  name: string
  entries: OperationLogEntry[]
}

export interface SegmentLoadResult {
  segments: LoadedSegment[]
  corruptLines: number
}

export interface SegmentAppendResult {
  segment: string
  removed: string[]
}

interface SegmentMeta {
  name: string
  path: string
  createdAt: number
  size: number
  validTail: boolean
}

let fallbackCounter = 0

function defaultToken(): string {
  fallbackCounter += 1
  return `${Math.random().toString(36).slice(2, 10)}${fallbackCounter.toString(36)}`
}

const SEGMENT_PATTERN = /^segment-(\d+)-[a-z0-9]+\.ndjson$/

function byteLength(text: string): number {
  return new TextEncoder().encode(text).length
}

function parseSegmentText(text: string): { entries: OperationLogEntry[]; corrupt: number; validTail: boolean } {
  const entries: OperationLogEntry[] = []
  let corrupt = 0
  let validTail = true
  const lines = text.split("\n")
  for (let i = 0; i < lines.length; i += 1) {
    let line = lines[i]
    if (i === 0) line = line.replace(/^\uFEFF/, "")
    if (!line.trim()) continue
    try {
      const parsed: unknown = JSON.parse(line)
      if (isOperationLogEntry(parsed)) {
        entries.push(parsed)
      } else {
        corrupt += 1
        if (i === lines.length - 1) validTail = false
      }
    } catch {
      corrupt += 1
      if (i === lines.length - 1) validTail = false
    }
  }
  // 文件末尾没有换行并不意味着最后一行损坏；下次写入会先补换行。
  return { entries, corrupt, validTail }
}

export class NdjsonOperationLogStore {
  private readonly limits: SegmentStoreLimits
  private segments: SegmentMeta[] | null = null
  private active: SegmentMeta | null = null
  private needsLeadingNewline = false
  private readonly now: () => number
  private readonly token: () => string

  constructor(
    private readonly files: OperationLogFileSystem,
    private readonly dir: string,
    options?: {
      limits?: Partial<SegmentStoreLimits>
      now?: () => number
      token?: () => string
    },
  ) {
    this.limits = { ...DEFAULT_SEGMENT_LIMITS, ...(options?.limits || {}) }
    this.now = options?.now || (() => Date.now())
    this.token = options?.token || defaultToken
  }

  private pathOf(name: string): string {
    return `${this.dir}/${name}`
  }

  /** 初次读取 / 测试中模拟重启；保留已成功写入的段。 */
  async load(): Promise<SegmentLoadResult> {
    await this.files.mkdir(this.dir)
    const names = (await this.files.readDir(this.dir)).filter(name => SEGMENT_PATTERN.test(name))
    const metas: SegmentMeta[] = []
    for (const name of names) {
      const match = SEGMENT_PATTERN.exec(name)
      const size = await this.files.statSize(this.pathOf(name))
      if (!match || size === null) continue
      metas.push({
        name,
        path: this.pathOf(name),
        createdAt: Number(match[1]),
        size,
        validTail: true,
      })
    }
    metas.sort((a, b) => (a.createdAt - b.createdAt) || a.name.localeCompare(b.name))

    await this.prune(metas, null)
    this.segments = metas
    this.active = null
    this.needsLeadingNewline = false

    const loaded: LoadedSegment[] = []
    let corruptLines = 0
    for (let i = 0; i < metas.length; i += 1) {
      const meta = metas[i]
      const text = await this.files.readText(meta.path)
      const parsed = parseSegmentText(text)
      corruptLines += parsed.corrupt
      meta.validTail = parsed.validTail
      if (parsed.entries.length) loaded.push({ name: meta.name, entries: parsed.entries })
      if (i === metas.length - 1) {
        if (parsed.validTail) {
          this.active = meta
          this.needsLeadingNewline = text.length > 0 && !text.endsWith("\n")
        }
      }
    }
    return { segments: loaded, corruptLines }
  }

  private async prune(metas: SegmentMeta[], active: SegmentMeta | null): Promise<string[]> {
    const removed: string[] = []
    const cutoff = this.now() - this.limits.maxAgeMs
    const drop = async (meta: SegmentMeta): Promise<boolean> => {
      if (meta === active) return false
      try {
        await this.files.remove(meta.path)
      } catch {
        // 清理失败不阻断写入；下一轮保留策略继续尝试。
        return false
      }
      const index = metas.indexOf(meta)
      if (index >= 0) metas.splice(index, 1)
      removed.push(meta.name)
      return true
    }

    for (const meta of [...metas]) {
      if (meta.createdAt < cutoff) await drop(meta)
    }
    let total = metas.reduce((sum, meta) => sum + meta.size, 0)
    for (const meta of [...metas]) {
      if (metas.length <= this.limits.maxSegments && total <= this.limits.maxTotalBytes) break
      if (await drop(meta)) total -= meta.size
    }
    return removed
  }

  private async startSegment(): Promise<SegmentMeta> {
    const segments = this.segments as SegmentMeta[]
    const used = new Set(segments.map(meta => meta.name))
    let createdAt = this.now()
    if (segments.length) createdAt = Math.max(createdAt, segments[segments.length - 1].createdAt + 1)
    let name = `segment-${createdAt}-${this.token()}.ndjson`
    while (used.has(name)) {
      createdAt += 1
      name = `segment-${createdAt}-${this.token()}.ndjson`
    }
    const meta: SegmentMeta = {
      name,
      path: this.pathOf(name),
      createdAt,
      size: 0,
      validTail: true,
    }
    await this.files.appendText(meta.path, "")
    segments.push(meta)
    this.active = meta
    this.needsLeadingNewline = false
    return meta
  }

  /** 追加一条记录。返回本次写入段与因保留策略被删除的旧段名。 */
  async append(entry: OperationLogEntry): Promise<SegmentAppendResult> {
    if (this.segments === null) await this.load()
    const line = `${JSON.stringify(entry)}\n`
    let bytes = byteLength(line)
    let prefix = ""
    if (this.active && this.needsLeadingNewline) {
      prefix = "\n"
      bytes += 1
    }
    if (!this.active || (this.active.size > 0 && this.active.size + bytes > this.limits.maxSegmentBytes)) {
      await this.startSegment()
      prefix = ""
      bytes = byteLength(line)
    }
    await this.files.appendText(this.active!.path, prefix + line)
    this.active!.size += bytes
    this.needsLeadingNewline = false
    const removed = await this.prune(this.segments as SegmentMeta[], this.active)
    if (removed.includes(this.active!.name)) this.active = null
    return { segment: this.active?.name || "", removed }
  }

  /** 删除本存储拥有的全部段。删除失败会抛出，由调用方报告清理失败。 */
  async clear(): Promise<string[]> {
    if (this.segments === null) await this.load()
    const metas = this.segments as SegmentMeta[]
    const removed: string[] = []
    for (const meta of metas) {
      try {
        await this.files.remove(meta.path)
      } catch (error) {
        throw error
      }
      removed.push(meta.name)
    }
    this.segments = []
    this.active = null
    this.needsLeadingNewline = false
    return removed
  }
}
