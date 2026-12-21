// 仓库体检输出解析（纯函数）：count-objects / cat-file --batch-check / rev-list --objects / ls-tree -l
//
// 为什么单独成文件：体检的三条命令输出体量都随对象数线性增长，必须边读边解析（见 lineSplitter）。
// 把「一行怎么解析」和「候选集怎么裁剪」抽成纯函数后，口径可以脱离 git 与 UI 单测；
// RepoCleanOps 只负责把流拼起来。

/** "12.50 MiB" / "1.2 MB" 人类可读体积 → 字节（count-objects -vH 输出解析） */
export function parseHumanSizeToBytes(s: string): number {
  const m = s.match(/([\d.]+)\s*(B|KB?|MB?|GB?|TB?)/i)
  if (!m) return 0
  const n = Number(m[1]) || 0
  const unit = m[2].toUpperCase().replace("B", "")
  const pow = unit === "" ? 0 : unit === "K" ? 1 : unit === "M" ? 2 : unit === "G" ? 3 : unit === "T" ? 4 : 0
  return Math.round(n * 1024 ** pow)
}

/**
 * 体积字段解析：`-v` 给 KiB 整数（不是字节，需 ×1024），`-vH` 给人类可读串（"12.50 MiB"）。
 * 快筛统一用 `-v`：1 KiB 粒度比 `-vH` 的两位小数 MiB 更细；代价是 <1 KiB 的小仓库会显示 0。
 */
function parseSizeField(raw: string): number {
  const value = raw.trim()
  return /^\d+$/.test(value) ? Number(value) * 1024 : parseHumanSizeToBytes(value)
}

/**
 * 解析 `git count-objects` 输出：打包体积 + 松散对象体积 + 对象总数（count + in-pack）。
 * 同时兼容 `-v`（KiB 整数）与 `-vH`（人类可读，旧调用方/旧测试仍在用）。
 *
 * 原先同一段解析在 scan / sizeAfter / measureRepoSize 三处各写一遍（只取字段不同），
 * 抽出来后新增字段只需改这里。`size`（松散对象）是快筛「仓库占用」与 packSize 的差额，
 * 不并入 packSize：既有「打包体积 / 占比」口径只认 size-pack，语义不能悄悄改。
 */
export function parseCountObjects(raw: string): { packSize: number, looseSize: number, objectCount: number } {
  let packSize = 0
  let looseSize = 0
  let objectCount = 0
  for (const line of raw.split("\n")) {
    const [k, v] = line.split(":").map((p) => p.trim())
    if (k === "size") looseSize = parseSizeField(v || "")
    else if (k === "size-pack") packSize = parseSizeField(v || "")
    else if (k === "count" || k === "in-pack") objectCount += Number(v) || 0
  }
  return { packSize, looseSize, objectCount }
}

/** `cat-file --batch-check` 行解析结果 */
export interface BatchCheckLine {
  hash: string
  type: string
  /** 字节；missing 行没有 size（NaN） */
  size: number
}

/**
 * 解析 `<hash> <type> <size>`；missing 对象是 `<hash> missing`（只有两段）。
 * 不是三段的 blob 行由调用方按 type 过滤。
 */
export function parseBatchCheckLine(line: string): BatchCheckLine | null {
  const parts = line.trim().split(/\s+/)
  if (parts.length < 2) return null
  return {
    hash: parts[0],
    type: parts[1],
    size: parts.length >= 3 ? Number(parts[2]) : Number.NaN,
  }
}

/** `rev-list --objects` 行解析结果（树对象没有路径） */
export interface RevListObjectLine {
  hash: string
  /** 空串 = 树对象行（只有 hash） */
  path: string
}

/** 解析 `<hash>[ <path>]`；path 可含空格，故只按第一个空格切 */
export function parseRevListObjectLine(line: string): RevListObjectLine | null {
  if (!line) return null
  const idx = line.indexOf(" ")
  if (idx < 0) return { hash: line.trim(), path: "" }
  return { hash: line.slice(0, idx), path: line.slice(idx + 1).trim() }
}

/** `ls-tree -l` 行解析结果 */
export interface LsTreeLine {
  type: string
  hash: string
  /** 字节；树/子模块条目为 NaN（`-`） */
  size: number
  path: string
}

/** 解析 `<mode> <type> <hash> <size>\t<path>`（path 可含空格，所以先按 tab 切） */
export function parseLsTreeLine(line: string): LsTreeLine | null {
  const tab = line.indexOf("\t")
  if (tab < 0) return null
  const meta = line.slice(0, tab).trim().split(/\s+/)
  if (meta.length < 4) return null
  return {
    type: meta[1],
    hash: meta[2],
    size: Number(meta[3]),
    path: line.slice(tab + 1),
  }
}

/**
 * 体检候选集：**超阈值 blob（全收，列表全部展示） + 体积 Top K（K = topN × 8，仅作最小 N 行兜底）**。
 *
 * 为什么要裁剪：百万对象仓库里把每个 blob 的 hash/size/path 都留在内存是数百 MB；
 * 超阈值 blob 本身已经全收（用于精确计数/体积和完整列表），其余只留最大的前 K 个，
 * 在超阈值条目不足 N 条时补齐浏览列表。
 *
 * 为什么 Top K 取 8×N：候选还要过一遍「可达」过滤。BFG 刚重写完、尚未 gc 的仓库里
 * 最大的一批对象可能全是不可达的；8 倍余量让绝大多数情况仍能凑满 N 行。极端情况下
 * （>7/8 的头部对象不可达）列表会少于 N 行——数量/体积/路径依然正确，只是不补位。
 */
export class BlobCandidates {
  /** Top K 候选（可能被裁剪） */
  private top = new Map<string, number>()
  /** 超阈值候选（永不裁剪，用于精确计数） */
  private oversized = new Map<string, number>()
  /** 当前 Top K 里的最小体积：用于 O(1) 拒绝进不了榜的条目 */
  private minKept = Number.POSITIVE_INFINITY
  private readonly keep: number

  constructor(topN: number, private readonly thresholdBytes: number) {
    this.keep = Math.max(1, topN * 8)
  }

  /** 喂一个 blob（非 blob / 非法 size 由调用方过滤） */
  add(hash: string, size: number): void {
    if (!Number.isFinite(size) || size < 0) return
    if (size > this.thresholdBytes) this.oversized.set(hash, size)
    if (this.top.has(hash)) return
    if (this.top.size >= this.keep && size <= this.minKept) return
    this.top.set(hash, size)
    if (size < this.minKept) this.minKept = size
    if (this.top.size > this.keep * 2) this.prune()
  }

  /** 候选体积；不是候选返回 undefined（注意 0 字节 blob 也会返回 0，调用方须判 undefined） */
  sizeOf(hash: string): number | undefined {
    return this.oversized.get(hash) ?? this.top.get(hash)
  }

  /** 该 blob 是否超过阈值（候选存在但未必可达，可达性由调用方判定） */
  isOversized(hash: string): boolean {
    return this.oversized.has(hash)
  }

  /** 全部候选（超阈值 ∪ Top K）；只在收尾时取一次 */
  entries(): Map<string, number> {
    if (this.oversized.size === 0) return new Map(this.top)
    const merged = new Map(this.top)
    for (const [hash, size] of this.oversized) merged.set(hash, size)
    return merged
  }

  /** 当前 Top K 条数（测试与诊断用） */
  get topCount(): number {
    return this.top.size
  }

  /** 超阈值候选条数（= 全部对象里的超阈值数，尚未做可达过滤） */
  get oversizedCount(): number {
    return this.oversized.size
  }

  /** 裁剪回 Top K（保留体积最大的 K 个） */
  private prune(): void {
    const kept = [...this.top.entries()].sort((a, b) => b[1] - a[1]).slice(0, this.keep)
    this.top = new Map(kept)
    this.minKept = kept.length > 0 ? kept[kept.length - 1][1] : Number.POSITIVE_INFINITY
  }
}
