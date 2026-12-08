// BFG Repo-Cleaner 运行时层：Java 探测 + bfg.jar 下载缓存 + bfg 进程执行
import type { BfgOutputWarning, BfgPrefs } from "../types/meta"
import type { ChildProcess } from "node:child_process"
import { getNodeCrypto, getNodeFsPathOs, getNodeHttp, getNodeProcessModules } from "@/utils/nodeModules"
import { getWorkspaceDir } from "@/api"
import type { Plugin } from "siyuan"
import { createBfgWarningCollector, isBfgNoopLine } from "../utils/bfgOutput"
import { createLineSplitter } from "../utils/lineSplitter"

/** BFG 版本（升级时同步更换下载 URL、体积与 SHA-1） */
const BFG_VERSION = "1.15.0"
/** 官方产物体积（字节）：用于「下载是否完整」的校验，也防代理错误页被当成 jar 落盘 */
const BFG_JAR_BYTES = 14721936
/** 官方 SHA-1（Maven Central 的 .sha1 文件；三个下载源必须是同一份产物） */
const BFG_JAR_SHA1 = "ac4b73d6f9c596fc5a5ecec37c632ae4c51144ae"
/**
 * 下载源（按顺序尝试）：Maven Central 为主源，国内镜像作备源。
 * 不再用 GitHub Release：官方从 v1.14 起只往 Maven 发布，Release 里没有附件（实测 404）。
 */
const BFG_DOWNLOAD_URLS = [
  `https://repo1.maven.org/maven2/com/madgag/bfg/${BFG_VERSION}/bfg-${BFG_VERSION}.jar`,
  `https://maven.aliyun.com/repository/central/com/madgag/bfg/${BFG_VERSION}/bfg-${BFG_VERSION}.jar`,
  `https://mirrors.cloud.tencent.com/nexus/repository/maven-public/com/madgag/bfg/${BFG_VERSION}/bfg-${BFG_VERSION}.jar`,
]
/** bfg 进程默认超时（大仓库历史重写耗时较长） */
const BFG_TIMEOUT_MS = 600000
/** java -version 探测超时 */
const JAVA_DETECT_TIMEOUT_MS = 5000

/** Java 探测结果 */
export interface JavaDetectResult {
  ok: boolean
  version: string
  /** 解析出的主版本号（Java 8 → 8；"1.8.0_291" 归一为 8；解析失败为 0，调用方不要据此拦截） */
  major: number
  path: string
}

/** 解析 java -version 输出中的版本串（输出在 stderr，如 openjdk version "17.0.2"） */
export function parseJavaVersion(output: string): string {
  const m = output.match(/(?:openjdk|java|version)\s+version\s+"([^"]+)"/i) || output.match(/"(\d+[\d._]*)"/)
  return m ? m[1] : ""
}

/**
 * 版本串 → 主版本号。
 *
 * 兼容两种命名：Java 9+ 是 "17.0.2"，Java 8 及更早是 "1.8.0_291"（主版本在第二段）。
 * 解析不出来返回 0：宁可放行，也不要因为输出格式少见就把可用的 Java 拦掉。
 */
export function parseJavaMajor(version: string): number {
  const m = version.match(/^(\d+)(?:\.(\d+))?/)
  if (!m) return 0
  const [, first, second] = m
  if (first === "1" && second) return Number(second)
  const n = Number(first)
  return Number.isFinite(n) ? n : 0
}

export class BfgOps {
  private plugin: Plugin
  private prefs: { load: () => Promise<BfgPrefs> }
  /** 在跑的 bfg 子进程：插件卸载/禁用时统一 kill，避免残留 java 继续写临时目录 */
  private activeChildren = new Set<ChildProcess>()

  constructor(plugin: Plugin, prefs: { load: () => Promise<BfgPrefs> }) {
    this.plugin = plugin
    this.prefs = prefs
  }

  /** 杀掉当前在跑的 bfg 进程（manager.destroy 调用；停止后 Promise 由 close 事件收尾） */
  cancelActive(): void {
    for (const child of this.activeChildren) {
      try { child.kill("SIGTERM") } catch { /* 进程已退出则忽略 */ }
    }
    this.activeChildren.clear()
  }

  /** 解析 java 可执行文件名（Windows 补 .exe） */
  private javaBin(base = "java"): string {
    return process.platform === "win32" ? `${base}.exe` : base
  }

  /** 按优先级解析 java 路径候选：用户自定义 → JAVA_HOME → PATH（顺序由调用方保证） */
  private async resolveJavaPath(): Promise<string> {
    const prefs = await this.prefs.load()
    if (prefs.javaPath) return prefs.javaPath

    const { fs, path } = getNodeFsPathOs() || {}
    const javaHome = process.env.JAVA_HOME
    if (javaHome && fs && path) {
      const candidate = path.join(javaHome, "bin", this.javaBin())
      try {
        if (fs.existsSync(candidate)) return candidate
      } catch { /* 探测失败继续走 PATH */ }
    }
    return this.javaBin()
  }

  /**
   * 探测 Java 运行时（java -version 版本串输出在 stderr）
   * 探测顺序：bfgPrefs.javaPath → $JAVA_HOME/bin/java → PATH
   */
  async detectJava(): Promise<JavaDetectResult> {
    const cp = getNodeProcessModules()?.child_process
    if (!cp) return { ok: false, version: "", major: 0, path: "" }

    const javaPath = await this.resolveJavaPath()
    return new Promise<JavaDetectResult>((resolve) => {
      try {
        cp.execFile(
          javaPath, ["-version"],
          { timeout: JAVA_DETECT_TIMEOUT_MS, windowsHide: true },
          (error: (Error & { killed?: boolean }) | null, _stdout: string, stderr: string) => {
            // java -version 成功时也输出到 stderr（error 为 null 即探测成功）
            if (error) {
              resolve({ ok: false, version: "", major: 0, path: javaPath })
              return
            }
            const version = parseJavaVersion(stderr)
            resolve({ ok: true, version, major: parseJavaMajor(version), path: javaPath })
          },
        )
      } catch {
        resolve({ ok: false, version: "", major: 0, path: javaPath })
      }
    })
  }

  /** bfg.jar 缓存目录：<workspace>/data/storage/petal/<plugin.name>/bin/ */
  private async getJarDir(): Promise<string> {
    const workspace = await getWorkspaceDir()
    if (!workspace) return ""
    const node = getNodeFsPathOs()
    if (!node) return ""
    return node.path.join(workspace, "data", "storage", "petal", this.plugin.name, "bin")
  }

  /** bfg.jar 实际路径：用户自定义覆盖 → 默认缓存路径；jarOk 表示文件是否存在 */
  async getJarState(): Promise<{ jarPath: string, jarOk: boolean }> {
    const prefs = await this.prefs.load()
    const node = getNodeFsPathOs()
    if (!node) return { jarPath: "", jarOk: false }
    const { fs } = node

    if (prefs.jarPath) {
      try {
        return { jarPath: prefs.jarPath, jarOk: fs.existsSync(prefs.jarPath) }
      } catch {
        return { jarPath: prefs.jarPath, jarOk: false }
      }
    }

    const jarDir = await this.getJarDir()
    if (!jarDir) return { jarPath: "", jarOk: false }
    const jarPath = node.path.join(jarDir, `bfg-${BFG_VERSION}.jar`)
    try {
      // 体积对不上 = 上次下载被截断 / 代理把错误页当 jar 写盘：当作未就绪，引导重新下载
      const stat = fs.statSync(jarPath)
      return { jarPath, jarOk: stat.isFile() && stat.size === BFG_JAR_BYTES }
    } catch {
      return { jarPath, jarOk: false }
    }
  }

  /**
   * 下载 bfg.jar 到插件数据目录（主源失败自动切备源；流式写盘 + 进度回调，临时文件 rename 原子落位）
   * @param onProgress 进度回调（0~100）
   */
  async downloadJar(onProgress?: (pct: number) => void): Promise<string> {
    const node = getNodeFsPathOs()
    const http = getNodeHttp()
    if (!node || !http) throw new Error("当前环境不支持文件下载")
    const { fs, path } = node

    const jarDir = await this.getJarDir()
    if (!jarDir) throw new Error("无法获取工作区路径，请手动下载 bfg.jar 并在设置中指定路径")
    fs.mkdirSync(jarDir, { recursive: true })
    const jarPath = path.join(jarDir, `bfg-${BFG_VERSION}.jar`)
    const tmpPath = `${jarPath}.download`

    let lastError: Error | null = null
    for (const url of BFG_DOWNLOAD_URLS) {
      try {
        await this.downloadToFile(url, tmpPath, onProgress)
        this.verifyJarFile(tmpPath)
        fs.renameSync(tmpPath, jarPath)
        return jarPath
      } catch (e) {
        lastError = e instanceof Error ? e : new Error(String(e))
        try { fs.rmSync(tmpPath, { force: true }) } catch { /* 忽略 */ }
      }
    }
    throw new Error(`bfg.jar 下载失败（主源与镜像均不可用）：${lastError?.message || "未知错误"}\n可手动下载 bfg-${BFG_VERSION}.jar 后在 gitPush 设置中指定 jar 路径`)
  }

  /**
   * 校验下载产物：体积 + SHA-1。
   *
   * 只信 HTTP 200 不够：公司代理或异常镜像可能把 HTML 错误页当 200 返回，写盘后会被
   * 当成「jar 已就绪」，直到执行时才报 Invalid or corrupt jarfile。
   */
  private verifyJarFile(filePath: string): void {
    const node = getNodeFsPathOs()
    const cryptoMod = getNodeCrypto()
    if (!node || !cryptoMod) throw new Error("当前环境无法校验下载文件")
    const { fs } = node

    const size = fs.statSync(filePath).size
    if (size !== BFG_JAR_BYTES) {
      throw new Error(`下载文件体积不符（期望 ${BFG_JAR_BYTES} B，实际 ${size} B）`)
    }
    const hash = cryptoMod.crypto.createHash("sha1").update(fs.readFileSync(filePath)).digest("hex")
    if (hash !== BFG_JAR_SHA1) {
      throw new Error("SHA-1 校验失败，产物可能被代理或镜像替换")
    }
  }

  /** Node https 直连下载到文件（跟随 30x 重定向，流式写盘防大文件驻留内存） */
  private downloadToFile(url: string, destPath: string, onProgress?: (pct: number) => void): Promise<void> {
    const http = getNodeHttp()
    const node = getNodeFsPathOs()
    if (!http || !node) return Promise.reject(new Error("当前环境不支持文件下载"))
    const { fs } = node

    return new Promise((resolve, reject) => {
      const request = (targetUrl: string, redirectsLeft: number) => {
        const req = http.https.get(targetUrl, (res) => {
          // 跟随重定向（Maven Central / GitHub Release 均可能 30x）
          if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
            res.resume()
            if (redirectsLeft <= 0) {
              reject(new Error("重定向次数过多"))
              return
            }
            request(res.headers.location, redirectsLeft - 1)
            return
          }
          if (res.statusCode !== 200) {
            res.resume()
            reject(new Error(`HTTP ${res.statusCode}`))
            return
          }

          const total = Number(res.headers["content-length"]) || 0
          let received = 0
          const stream = fs.createWriteStream(destPath)
          let done = false
          /** 失败收尾：销毁写流与响应，避免留下半开的 fd 与仍在写盘的临时文件 */
          const fail = (error: Error) => {
            if (done) return
            done = true
            try { stream.destroy() } catch { /* 忽略 */ }
            try { res.destroy() } catch { /* 忽略 */ }
            reject(error)
          }
          res.on("data", (chunk: { length: number }) => {
            received += chunk.length
            if (onProgress && total > 0) {
              onProgress(Math.min(100, Math.round((received / total) * 100)))
            }
          })
          res.pipe(stream)
          stream.on("finish", () => {
            if (done) return
            done = true
            resolve()
          })
          stream.on("error", (e: Error) => fail(e))
          res.on("error", (e: Error) => fail(e))
          res.on("aborted", () => fail(new Error("下载中断")))
        })
        req.on("error", reject)
        req.setTimeout(60000, () => {
          req.destroy(new Error("下载超时（60s 无响应）"))
        })
      }
      request(url, 5)
    })
  }

  /**
   * 执行 bfg 进程（java -jar bfg.jar <args> <repo>）
   *
   * 用 spawn 流式消费而不是 execFile：BFG 在超大仓库会把大量进度/错误写满 stdout，
   * 10MB maxBuffer 会让 execFile **杀掉一个已经完成重写的进程**并把它报成失败。
   * 这里逐行喂告警收集器、只保留 8KB 尾部用于错误文案，不保存全文。
   *
   * 强制 UTF-8 输出：中文 Windows 上 JVM 默认按系统代码页（GBK）写 stdout/stderr，
   * 被按 UTF-8 解码后含中文的路径/文件名会显示成乱码；`setEncoding` 让流按多字节边界解码
   * （`String(Buffer)` 在 chunk 边界会把中文截成替换字符）。
   *
   * @param cwd 工作目录（bfg 对 cwd 敏感度低，传仓库所在目录即可）
   * @param onOutput 流式输出回调（bfg 进度日志走 stdout、SLF4J 错误走 stderr）
   * @returns 告警汇总（结果页用）+ 输出尾部（错误文案用）+ noop（BFG 未改写任何提交）
   */
  async runBfg(
    jarPath: string,
    javaPath: string,
    args: string[],
    cwd: string,
    onOutput?: (chunk: string) => void,
    signal?: AbortSignal,
  ): Promise<{ warnings: BfgOutputWarning | null, outputTail: string, noop: boolean }> {
    const cp = getNodeProcessModules()?.child_process
    if (!cp) throw new Error("Node 环境不可用")
    if (signal?.aborted) return Promise.reject(new Error("操作已取消"))
    return new Promise((resolve, reject) => {
      const collector = createBfgWarningCollector()
      /** BFG 是否报告「没有提交需要改写」（退出码仍为 0，必须单独识别） */
      let noop = false
      // BFG 用 \r 原地刷新进度，故把单独 \r 也当行结束
      const splitter = createLineSplitter((line) => {
        collector.feed(line)
        if (!noop && isBfgNoopLine(line)) noop = true
      }, { carriageReturn: true })
      let tail = ""
      let settled = false
      let timedOut = false
      let canceled = false

      let child: ChildProcess
      try {
        child = cp.spawn(
          javaPath,
          [
            // 必须在 -jar 之前：JVM 参数顺序敏感
            "-Dfile.encoding=UTF-8",
            "-Dsun.stdout.encoding=UTF-8",
            "-Dsun.stderr.encoding=UTF-8",
            // JDK 19+ 的等价新属性名（旧 JDK 忽略未知属性）
            "-Dstdout.encoding=UTF-8",
            "-Dstderr.encoding=UTF-8",
            "-jar",
            jarPath,
            ...args,
          ],
          { cwd, windowsHide: true },
        )
      } catch (e: unknown) {
        reject(new Error(`bfg 启动失败：${e instanceof Error ? e.message : String(e)}`))
        return
      }
      this.activeChildren.add(child)

      const onAbort = () => {
        canceled = true
        try { child.kill("SIGTERM") } catch { /* 进程已退出则忽略 */ }
      }
      signal?.addEventListener("abort", onAbort, { once: true })
      // abort 可能恰好发生在 spawn 与 addEventListener 之间：补一次判定，避免进程没人 kill
      if (signal?.aborted) onAbort()

      const timer = setTimeout(() => {
        timedOut = true
        try { child.kill("SIGTERM") } catch { /* 忽略 */ }
      }, BFG_TIMEOUT_MS)

      const finish = (error: Error | null) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        signal?.removeEventListener("abort", onAbort)
        this.activeChildren.delete(child)
        if (error) reject(error)
        else resolve({ warnings: collector.result(), outputTail: tail, noop })
      }

      // setEncoding 用 StringDecoder 解码：chunk 边界不会把中文截成替换字符
      child.stdout?.setEncoding("utf8")
      child.stdout?.on("data", (chunk: string) => {
        onOutput?.(chunk)
        try { splitter.push(chunk) } catch { /* 单行超限：停止喂告警，不影响进程本身 */ }
      })
      child.stderr?.setEncoding("utf8")
      child.stderr?.on("data", (chunk: string) => {
        tail = (tail + chunk).slice(-8000)
        onOutput?.(chunk)
        try { splitter.push(chunk) } catch { /* 同上 */ }
      })

      child.on("error", (err: Error) => {
        // 被 abort kill 时 Node 也可能先抛 error：取消优先，不能记成「BFG 失败」
        if (canceled || signal?.aborted) {
          finish(new Error("操作已取消"))
          return
        }
        finish(new Error(`bfg 执行失败: ${err.message}`))
      })
      child.on("close", (code: number | null) => {
        if (timedOut) {
          finish(new Error(`bfg 执行超时（已终止）${tail ? `\n${tail}` : ""}`))
          return
        }
        // 取消优先于退出码：被 abort kill 的进程 code 为 null/143，不能报成「BFG 失败」
        if (canceled || signal?.aborted) {
          finish(new Error("操作已取消"))
          return
        }
        if (code !== 0) {
          finish(new Error(`${tail ? `bfg 执行失败\n${tail}` : `bfg 执行失败（exit code: ${code ?? "未知"}）`}`))
          return
        }
        try { splitter.flush() } catch { /* 忽略尾行解析失败 */ }
        finish(null)
      })
    })
  }
}
