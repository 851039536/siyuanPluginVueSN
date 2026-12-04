// BFG 运行输出解析（纯函数）：从 bfg 的 stdout/stderr 里挑出需要用户处理的错误行
//
// 背景：BFG 内部出现对象写盘失败时**仍会以退出码 0 结束**并打印 "BFG run is complete!"。
// 典型场景（Windows 实测）：杀软/索引器占住 %TEMP% 里的新对象，jgit 把临时对象 move 到
// objects/xx/ 时抛 AccessDeniedException，被 SLF4J 记为一行 ERROR，但清理流程继续并把
// 引用指向可能没写完的 mirror —— 只看退出码会把「历史可能没重写完」误判为成功。
// 这里把错误行提取成结构化结果，交给结果页显式提示「排除杀软后重跑」。
//
// 流式化改造：原先先 `split(/\r?\n/)` 再遍历，等于把 10MB 输出与行数组同时驻留；
// 现在 collector 逐行 feed，`seen` 用 32 位哈希（只留样例原文），内存不随错误行数线性增长。
import type { BfgOutputWarning } from "../types/meta"

/** SLF4J 输出行：`[scala-execution-context-global-58] ERROR org.eclipse.jgit... - ...` */
const SLF4J_ERROR_RE = /\]\s+ERROR\s+/
/** 异常/错误类行：`java.nio.file.AccessDeniedException: C:\...`（堆栈帧与 Caused by 不取） */
const EXCEPTION_LINE_RE = /^(?:[A-Za-z_$][\w$]*\.)+[A-Z][\w$]*(?:Exception|Error)(?::|\s*$)/

/** 单条样例的最大长度（悬停提示用，避免整段堆栈撑爆 tooltip） */
const SAMPLE_MAX_LEN = 240

/** 增量告警收集器：逐行喂入，最后取结果 */
export interface BfgWarningCollector {
  feed: (rawLine: string) => void
  result: () => BfgOutputWarning | null
}

/** FNV-1a 32 位哈希：只用于去重，碰撞概率可忽略（碰撞最多让 count 少算 1） */
function hashLine(text: string): number {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

/**
 * 创建逐行告警收集器。
 *
 * @param sampleLimit 最多保留几条样例（默认 3；count 始终是去重后的全量）
 */
export function createBfgWarningCollector(sampleLimit = 3): BfgWarningCollector {
  const seen = new Set<number>()
  const sample: string[] = []
  return {
    feed(rawLine: string) {
      const text = rawLine.trim()
      if (!text) return
      if (!SLF4J_ERROR_RE.test(text) && !EXCEPTION_LINE_RE.test(text)) return
      const hash = hashLine(text)
      if (seen.has(hash)) return
      seen.add(hash)
      if (sample.length < sampleLimit) {
        sample.push(text.length > SAMPLE_MAX_LEN ? `${text.slice(0, SAMPLE_MAX_LEN)}…` : text)
      }
    },
    result() {
      return seen.size > 0 ? { count: seen.size, sample } : null
    },
  }
}

/**
 * 提取 BFG 运行期错误（整段文本版本；流式调用方请直接用 createBfgWarningCollector）。
 *
 * @param raw bfg 的 stdout + stderr（两路合并传入；SLF4J 默认写 stderr，进度写 stdout）
 * @param sampleLimit 最多保留几条样例（默认 3；count 始终是去重后的全量）
 * @returns 无错误行时返回 null（与「成功但无告警」区分）
 */
export function extractBfgWarnings(raw: string, sampleLimit = 3): BfgOutputWarning | null {
  const collector = createBfgWarningCollector(sampleLimit)
  for (const line of raw.split(/\r?\n/)) collector.feed(line)
  return collector.result()
}
