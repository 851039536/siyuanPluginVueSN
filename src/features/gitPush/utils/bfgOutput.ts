// BFG 运行输出解析（纯函数）：从 bfg 的 stdout/stderr 里挑出需要用户处理的错误行
//
// 背景：BFG 内部出现对象写盘失败时**仍会以退出码 0 结束**并打印 "BFG run is complete!"。
// 典型场景（Windows 实测）：杀软/索引器占住 %TEMP% 里的新对象，jgit 把临时对象 move 到
// objects/xx/ 时抛 AccessDeniedException，被 SLF4J 记为一行 ERROR，但清理流程继续并把
// 引用指向可能没写完的 mirror —— 只看退出码会把「历史可能没重写完」误判为成功。
// 这里把错误行提取成结构化结果，交给结果页显式提示「排除杀软后重跑」。
import type { BfgOutputWarning } from "../types/meta"

/** SLF4J 输出行：`[scala-execution-context-global-58] ERROR org.eclipse.jgit... - ...` */
const SLF4J_ERROR_RE = /\]\s+ERROR\s+/
/** 异常/错误类行：`java.nio.file.AccessDeniedException: C:\...`（堆栈帧与 Caused by 不取） */
const EXCEPTION_LINE_RE = /^(?:[A-Za-z_$][\w$]*\.)+[A-Z][\w$]*(?:Exception|Error)(?::|\s*$)/

/** 单条样例的最大长度（悬停提示用，避免整段堆栈撑爆 tooltip） */
const SAMPLE_MAX_LEN = 240

/**
 * 提取 BFG 运行期错误。
 *
 * @param raw bfg 的 stdout + stderr（两路合并传入；SLF4J 默认写 stderr，进度写 stdout）
 * @param sampleLimit 最多保留几条样例（默认 3；count 始终是去重后的全量）
 * @returns 无错误行时返回 null（与「成功但无告警」区分）
 */
export function extractBfgWarnings(raw: string, sampleLimit = 3): BfgOutputWarning | null {
  const seen = new Set<string>()
  const sample: string[] = []
  for (const line of raw.split(/\r?\n/)) {
    const text = line.trim()
    if (!text) continue
    if (!SLF4J_ERROR_RE.test(text) && !EXCEPTION_LINE_RE.test(text)) continue
    if (seen.has(text)) continue
    seen.add(text)
    if (sample.length < sampleLimit) {
      sample.push(text.length > SAMPLE_MAX_LEN ? `${text.slice(0, SAMPLE_MAX_LEN)}…` : text)
    }
  }
  return seen.size > 0 ? { count: seen.size, sample } : null
}
