// git --progress 输出增量解析：\r 原地刷新、\n 换行、分块截断，输出真实阶段与百分比
import type { GitProgressStage } from "../types/pipeline"

/** 解析出的一条进度事件（stage 缺省表示只有文本消息，不推进阶段） */
export interface GitProgressLineEvent {
  stage?: GitProgressStage
  percent?: number
  detail: string
}

/** --progress 进度行（含远端 sideband 转发的 remote: 前缀） */
const PROGRESS_LINE_RE = /^(?:remote:\s*)?(?:enumerating objects|counting objects|compressing objects|writing objects|receiving objects|unpacking objects|resolving deltas|delta compression using)\b/i

// git 的进度行来自终端语义：用户配置强制着色时夹带 ANSI 转义；Windows 上还可能残留退格等控制字符。
// 在识别阶段之前清掉它们，避免原样进入详情文本后变成不可见字符或破坏阶段匹配。
const OSC_ESCAPE_RE = /\u001b\][^\u0007]*(?:\u0007|\u001b\\)/g
const CSI_ESCAPE_RE = /\u001b\[[0-?]*[ -/]*[@-~]/g
const OTHER_ESCAPE_RE = /\u001b[@-_]/g
const CONTROL_CHAR_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g

function sanitizeTerminalLine(raw: string): string {
  return raw
    .replace(OSC_ESCAPE_RE, "")
    .replace(CSI_ESCAPE_RE, "")
    .replace(OTHER_ESCAPE_RE, "")
    .replace(CONTROL_CHAR_RE, "")
    .trim()
}

/**
 * 从 git 输出中剔除 --progress 进度行，保留其余原文。
 *
 * 为什么需要：进度行会按对象数刷出成百上千条，而失败原因总在其后；错误展示有长度
 * 上限时（如输出面板只渲染前 500 字符），进度会把 `fatal:` / `error:` 整段挤掉，
 * 用户只能看到 "Counting objects: 13%" 却看不到根因。
 */
export function stripGitProgress(text: string): string {
  if (!text) return ""
  return text
    .split(/\r\n|\r|\n/)
    .filter((line) => !PROGRESS_LINE_RE.test(line.trim()))
    .join("\n")
    .trim()
}

/** 阶段识别：顺序即优先级，先匹配到的生效 */
const STAGE_RULES: { re: RegExp, stage: GitProgressStage }[] = [
  { re: /^enumerating objects/i, stage: "enumerating" },
  { re: /^counting objects/i, stage: "counting" },
  { re: /^delta compression using/i, stage: "deltaCompression" },
  { re: /^compressing objects/i, stage: "compressing" },
  { re: /^writing objects/i, stage: "writing" },
  { re: /^receiving objects/i, stage: "receiving" },
  { re: /^unpacking objects/i, stage: "unpacking" },
  { re: /^resolving deltas/i, stage: "resolving" },
  // push 特有："To <url>" 表示已连上远端、等待服务端处理；成功后的 ref 行再推进 updating
  { re: /^to\s+\S+/i, stage: "remote" },
  { re: /->\s*\S+/, stage: "updating" },
  // pull 快进：git 不打印 To/refspec，而是 Updating abc..def / Fast-forward
  { re: /^(updating\s+[0-9a-f]+|fast-forward)/i, stage: "updating" },
]

/** 错误 / 警告 / 普通远端消息：只作为 detail，不推进阶段 */
const DETAIL_ONLY_RE = /^(error|fatal|warning|hint|note):/i

/** 单行解析 */
function parseLine(line: string): GitProgressLineEvent | null {
  const isRemote = /^remote:\s*/i.test(line)
  // 远端 sideband 会把进度也加上 remote: 前缀，剥掉后再识别阶段
  const body = isRemote ? line.replace(/^remote:\s*/i, "").trim() : line
  if (!body) return null

  const percentMatch = body.match(/(\d{1,3})%/)
  const percent = percentMatch ? Math.max(0, Math.min(100, Number(percentMatch[1]))) : undefined

  // 被拒推送行（"! [rejected] main -> main"）：只作为错误 detail，不能点亮「更新引用」
  if (/^!|\[rejected\]/i.test(body)) {
    return { detail: body }
  }

  if (DETAIL_ONLY_RE.test(body)) {
    return { detail: body }
  }

  for (const rule of STAGE_RULES) {
    if (rule.re.test(body)) {
      return { stage: rule.stage, percent, detail: body }
    }
  }

  // 纯远端消息（如 "remote: Create a pull request..."）不推进阶段
  return isRemote ? { detail: body } : null
}

/**
 * 创建增量解析器。每个远程 / 每次重试都新建一个，避免多远程并行时串流。
 *
 * 解析器只做「行 → 事件」的映射与去重，不持有业务状态：
 * - 同一阶段同一百分比重复出现（速度文本变化）不再重复上报；
 * - 阶段切换一定上报，便于 UI 推进；
 * - 阶段无百分比时只上报一次，避免刷屏。
 */
export function createGitProgressParser() {
  let carry = ""
  let lastStage: GitProgressStage | null = null
  let lastPercent: number | undefined
  let lastDetail = ""

  /** 单条事件是否需要上报（去重） */
  function shouldEmit(event: GitProgressLineEvent): boolean {
    if (!event.stage) {
      if (event.detail === lastDetail) return false
      lastDetail = event.detail
      return true
    }
    const stageChanged = event.stage !== lastStage
    const percentChanged = event.percent !== lastPercent
    lastStage = event.stage
    lastPercent = event.percent
    if (stageChanged) {
      lastDetail = event.detail
      return true
    }
    if (percentChanged) {
      lastDetail = event.detail
      return true
    }
    // 同阶段同百分比：只有 detail 变化才上报（如写入速度）
    if (event.detail !== lastDetail) {
      lastDetail = event.detail
      return true
    }
    return false
  }

  function consume(raw: string): GitProgressLineEvent[] {
    const line = sanitizeTerminalLine(raw)
    if (!line) return []
    const event = parseLine(line)
    return event && shouldEmit(event) ? [event] : []
  }

  return {
    /** 追加一个原始输出块，返回本次新增的有效事件 */
    push(chunk: string): GitProgressLineEvent[] {
      carry += chunk
      // \r\n 作为一个分隔符处理，避免 Windows 下产生空行
      const parts = carry.split(/\r\n|\r|\n/)
      carry = parts.pop() ?? ""
      const events: GitProgressLineEvent[] = []
      for (const part of parts) {
        events.push(...consume(part))
      }
      return events
    },
    /** 子进程结束时冲刷残留的半行 */
    flush(): GitProgressLineEvent[] {
      const rest = carry
      carry = ""
      return consume(rest)
    },
  }
}

/**
 * 双流进度汇聚器（stdout/stderr 各持一份解析器，交错分块不串流）：
 * RemoteOps 的 push/pull 进度发送与 SmartPullOps 的 fetch 进度此前各手写一份双 parser，
 * 只有解析器本体共用、汇聚层重复——且 SmartPull 那份漏了 flush，尾部半行进度永不抵达 UI。
 *
 * 本汇聚器只做「双路分发 + 事件映射」，不认识业务事件类型：业务侧通过 mapEvent 决定
 * 脱敏、阶段映射、百分比过滤，并返回要上报的事件（返回 null = 该行不上报）。
 * 事件顺序仍按各解析块到达序，与原两处手写实现一致（原也是分别 push 后逐条上报）。
 */
export function createDualStreamProgressSink<E>(opts: {
  /** 把一条解析事件映射为业务事件；返回 null 表示该行不向业务层上报 */
  mapEvent: (line: GitProgressLineEvent) => E | null
  /** 业务事件上报口 */
  emit: (event: E) => void
}): {
  /** 喂入一个原始块（标注来源流），内部按流分发到对应解析器并逐条映射上报 */
  push: (chunk: string, stream: "stdout" | "stderr") => void
  /** 子进程结束时冲刷两路残留半行（stdout 先、stderr 后，与原 RemoteOps 实现一致） */
  flush: () => void
} {
  const parsers = {
    stdout: createGitProgressParser(),
    stderr: createGitProgressParser(),
  }
  const consume = (events: GitProgressLineEvent[]): void => {
    for (const line of events) {
      const mapped = opts.mapEvent(line)
      if (mapped !== null) opts.emit(mapped)
    }
  }
  return {
    push: (chunk, stream) => consume(parsers[stream].push(chunk)),
    flush: () => {
      consume(parsers.stdout.flush())
      consume(parsers.stderr.flush())
    },
  }
}
