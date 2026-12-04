// 流式行切分（纯函数）：把子进程输出块切成完整行，跨块保留残行
//
// 为什么需要：仓库体检的 `cat-file --batch-all-objects` / `rev-list --objects` / `git log --raw`
// 在百万对象级仓库上输出可达数十 MB，`execFile` 的 maxBuffer（10MB）会直接杀掉命令；
// 而一次性 `split("\n")` 又会把全文与行数组同时留在内存里。这里按块切行，调用方逐行消费，
// 内存只与「单行长度 + 调用方自己的聚合状态」有关。
//
// 约定：只负责切分，不做 trim（调用方按自己的格式解析）；行尾的 `\r` 会剥掉（CRLF 输出）。
// `carriageReturn` 打开时把单独的 `\r` 也当行结束符（BFG 进度用 `\r` 原地刷新，没有 `\n`）。

/** 单个切分器实例（可复用：push 多次后 flush） */
export interface LineSplitter {
  /** 追加一块文本，按需回调完整行 */
  push: (chunk: string) => void
  /** 输出结束：把最后一段没有换行结尾的残行也回调一次 */
  flush: () => void
}

/** 单行最大长度默认 1MB：再长基本意味着命令用错了（如二进制内容走了文本通道） */
const DEFAULT_MAX_LINE_LENGTH = 1024 * 1024

/**
 * 创建行切分器。
 *
 * @param onLine 每收到一完整行回调一次（不含行尾 `\n` / `\r\n`）
 * @param options.carriageReturn 把单独的 `\r` 也视为行结束（默认 false）
 * @param options.maxLineLength 单行上限，超过抛错（防止误用导致无界缓冲）
 */
export function createLineSplitter(
  onLine: (line: string) => void,
  options: { carriageReturn?: boolean, maxLineLength?: number } = {},
): LineSplitter {
  const carriageReturn = options.carriageReturn ?? false
  const maxLineLength = options.maxLineLength ?? DEFAULT_MAX_LINE_LENGTH
  let buffer = ""

  /** 回调一行并剥掉 CRLF 残留的 `\r` */
  const emit = (line: string): void => {
    onLine(line.endsWith("\r") ? line.slice(0, -1) : line)
  }

  return {
    push(chunk: string) {
      buffer += chunk
      let start = 0
      for (let i = 0; i < buffer.length; i++) {
        const ch = buffer[i]
        if (ch === "\n") {
          emit(buffer.slice(start, i))
          start = i + 1
          continue
        }
        if (carriageReturn && ch === "\r") {
          // 块尾的 `\r` 可能是下一块 `\n` 的前半（CRLF 被切开），留给下一轮拼接
          if (i === buffer.length - 1) break
          emit(buffer.slice(start, i))
          if (buffer[i + 1] === "\n") i++
          start = i + 1
        }
      }
      buffer = buffer.slice(start)
      if (buffer.length > maxLineLength) {
        buffer = ""
        throw new Error(`输出单行超过 ${maxLineLength} 字节，已中止解析`)
      }
    },
    flush() {
      if (buffer.length === 0) return
      const rest = buffer
      buffer = ""
      emit(rest)
    },
  }
}
