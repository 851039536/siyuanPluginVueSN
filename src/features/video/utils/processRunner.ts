/**
 * 无 shell 的子进程执行器。
 *
 * 所有外部工具都以参数数组启动，用户输入不会进入 shell 解释。
 * Promise 只在 close/error 时结算一次，取消与超时会结束进程树并回收监听。
 */
import type { ChildProcess } from "node:child_process"
import { getNodeProcessModules } from "@/utils/nodeModules"

export interface ProcessRunOptions {
  cwd?: string
  signal?: AbortSignal
  timeoutMs?: number
  onStdoutLine?: (line: string) => void
  onStderrLine?: (line: string) => void
}

export interface ProcessRunResult {
  success: boolean
  code: number | null
  aborted: boolean
  timedOut: boolean
  stdout: string
  stderr: string
  error?: string
}

const MAX_CAPTURE = 1024 * 1024

class LineSplitter {
  private pending = ""
  private readonly decoder = new TextDecoder("utf-8")
  constructor(private readonly onLine: (line: string) => void) {}

  push(chunk: Uint8Array): void {
    this.pending += this.decoder.decode(chunk, { stream: true }).replace(/\r/g, "\n")
    this.drain()
  }

  flush(): void {
    this.pending += this.decoder.decode()
    this.drain()
    if (this.pending) {
      this.onLine(this.pending)
      this.pending = ""
    }
  }

  private drain(): void {
    let index = this.pending.indexOf("\n")
    while (index !== -1) {
      const line = this.pending.slice(0, index)
      this.pending = this.pending.slice(index + 1)
      if (line) this.onLine(line)
      index = this.pending.indexOf("\n")
    }
  }
}

function tailAppend(current: string, chunk: string): string {
  const next = current + chunk
  return next.length > MAX_CAPTURE ? next.slice(next.length - MAX_CAPTURE) : next
}

function terminateProcessTree(child: ChildProcess): void {
  const pid = child.pid
  if (!pid) return
  try {
    if (process.platform === "win32") {
      const modules = getNodeProcessModules()
      modules?.child_process.execFile(
        "taskkill",
        ["/PID", String(pid), "/T", "/F"],
        { windowsHide: true },
        () => undefined,
      )
    } else {
      try {
        process.kill(-pid, "SIGTERM")
      } catch {
        child.kill("SIGTERM")
      }
    }
  } catch {
    try {
      child.kill()
    } catch {
      // 进程已退出
    }
  }
}

/** 以参数数组执行外部程序；不经过 shell，不解析用户输入中的元字符。 */
export function runProcess(
  command: string,
  args: string[],
  options: ProcessRunOptions = {},
): Promise<ProcessRunResult> {
  return new Promise((resolve) => {
    const modules = getNodeProcessModules()
    if (!modules) {
      resolve({
        success: false,
        code: null,
        aborted: false,
        timedOut: false,
        stdout: "",
        stderr: "",
        error: "当前环境不支持外部程序调用",
      })
      return
    }
    if (options.signal?.aborted) {
      resolve({
        success: false,
        code: null,
        aborted: true,
        timedOut: false,
        stdout: "",
        stderr: "",
        error: "操作已取消",
      })
      return
    }

    let child: ChildProcess
    try {
      child = modules.child_process.spawn(command, args, {
        cwd: options.cwd,
        shell: false,
        windowsHide: true,
        detached: process.platform !== "win32",
        stdio: ["ignore", "pipe", "pipe"],
      })
    } catch (error) {
      resolve({
        success: false,
        code: null,
        aborted: false,
        timedOut: false,
        stdout: "",
        stderr: "",
        error: (error as Error).message,
      })
      return
    }

    let settled = false
    let aborted = false
    let timedOut = false
    let stdout = ""
    let stderr = ""
    const stdoutCaptureDecoder = new TextDecoder("utf-8")
    const stderrCaptureDecoder = new TextDecoder("utf-8")
    let timer: ReturnType<typeof setTimeout> | null = null

    const stdoutSplitter = new LineSplitter((line) => options.onStdoutLine?.(line))
    const stderrSplitter = new LineSplitter((line) => options.onStderrLine?.(line))

    const cleanup = () => {
      if (timer) clearTimeout(timer)
      options.signal?.removeEventListener("abort", onAbort)
    }

    const finish = (code: number | null, spawnError?: Error) => {
      if (settled) return
      settled = true
      cleanup()
      stdout = tailAppend(stdout, stdoutCaptureDecoder.decode())
      stderr = tailAppend(stderr, stderrCaptureDecoder.decode())
      stdoutSplitter.flush()
      stderrSplitter.flush()
      const success = code === 0 && !aborted && !timedOut && !spawnError
      const detail = stderr.trim().split("\n").slice(-2).join(" ").trim()
      resolve({
        success,
        code,
        aborted,
        timedOut,
        stdout,
        stderr,
        error: success
          ? undefined
          : aborted
            ? "操作已取消"
            : timedOut
              ? "操作超时"
              : spawnError?.message || detail || `进程退出码 ${code ?? "未知"}`,
      })
    }

    function onAbort() {
      aborted = true
      terminateProcessTree(child)
    }

    options.signal?.addEventListener("abort", onAbort, { once: true })
    if (options.timeoutMs && options.timeoutMs > 0) {
      timer = setTimeout(() => {
        timedOut = true
        terminateProcessTree(child)
      }, options.timeoutMs)
    }

    child.stdout?.on("data", (chunk: Uint8Array) => {
      stdout = tailAppend(stdout, stdoutCaptureDecoder.decode(chunk, { stream: true }))
      stdoutSplitter.push(chunk)
    })
    child.stderr?.on("data", (chunk: Uint8Array) => {
      stderr = tailAppend(stderr, stderrCaptureDecoder.decode(chunk, { stream: true }))
      stderrSplitter.push(chunk)
    })
    child.once("error", (error: Error) => finish(null, error))
    child.once("close", (code: number | null) => finish(code))
  })
}

/** 以 `-version` 等轻量参数真实执行一次，确认可执行文件可用。 */
export async function probeExecutable(
  command: string,
  args: string[] = ["-version"],
  timeoutMs: number = 8000,
): Promise<boolean> {
  const result = await runProcess(command, args, { timeoutMs })
  return result.success
}
