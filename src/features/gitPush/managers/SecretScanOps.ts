// 敏感信息扫描（只读）：git log -p 流式遍历全部可达提交的新增行，按规则聚合命中
//
// 与仓库体检（RepoCleanOps.scan）同属「只读、无写锁、可取消」的长任务；
// 区别是这里逐行做正则匹配，输出体量与历史长度成正比，因此必须：
//   · 走 execGitLines（不落全量缓冲）；
//   · 给显式超时（默认本地 60s 会直接杀掉大仓库扫描）；
//   · 命中数达上限时主动 kill 进程（SecretScanCapReached），而不是无限占内存。
import type {
  SecretFinding,
  SecretScanOptions,
  SecretScanProgress,
  SecretScanResult,
  SecretScanScope,
} from "../types/meta"
import { getErrorMessage } from "@/utils/stringUtils"
import type { GitExecutor } from "./GitExecutor"
import { parseLsTreeLine } from "../utils/repoScanParse"
import {
  SECRET_SCAN_HEAD_MAX_BYTES,
  SECRET_SCAN_HEAD_MAX_FILES,
  SECRET_SCAN_MAX_FILE_BYTES,
  SECRET_SCAN_MAX_FINDINGS,
  SECRET_SCAN_MAX_LINE_LENGTH,
  SECRET_SCAN_MAX_MATCH_LINE,
  SECRET_SCAN_RECENT_COMMITS,
  SECRET_SCAN_TIMEOUT_MS,
  SecretCollector,
  SecretScanCapReached,
} from "../utils/secretScan"
import { matchSecretLine, matchSecretPath, secretFingerprint } from "../utils/secretRules"
import { createSecretLogParser } from "../utils/secretScanParse"
import type { SecretCommitMeta } from "../utils/secretScanParse"
import { isCanceledError } from "../utils/errors"
import { parseCatFileBatch } from "../utils/gitOutput"

/** 统计提交范围/HEAD 复查的超时（远小于全量扫描，避免附加事实拖住收尾） */
const META_TIMEOUT_MS = 120_000
/** 进度节流：提交数与时间双阈值，避免每个提交都触发 Vue 更新（同时保证长扫描有可见反馈） */
const PROGRESS_COMMIT_STEP = 100
const PROGRESS_INTERVAL_MS = 250
/** recent 范围的合法区间 */
const RECENT_MIN = 1
const RECENT_MAX = 1_000_000

/** 扫描进度/结果回调 */
export interface SecretScanCallbacks {
  onProgress?: (progress: SecretScanProgress) => void
}

export class SecretScanOps {
  private executor: GitExecutor

  constructor(executor: GitExecutor) {
    this.executor = executor
  }

  /**
   * 扫描仓库历史中的敏感信息。
   *
   * @param projectPath 仓库根目录
   * @param options 范围/上限（缺省全部历史 + 300 条上限）
   * @param callbacks 进度回调（统计范围 → 扫描 → HEAD 复查）
   * @param signal 取消信号；取消时 reject("操作已取消")
   */
  async scan(
    projectPath: string,
    options: SecretScanOptions = {},
    callbacks: SecretScanCallbacks = {},
    signal?: AbortSignal,
  ): Promise<SecretScanResult> {
    const startedAt = Date.now()
    const scope: SecretScanScope = options.scope === "recent" ? "recent" : "all"
    const maxCommits = scope === "recent"
      ? clampInt(options.recentCommits, RECENT_MIN, RECENT_MAX, SECRET_SCAN_RECENT_COMMITS)
      : 0
    const maxFindings = clampInt(options.maxFindings, 1, 10_000, SECRET_SCAN_MAX_FINDINGS)

    const emit = (progress: SecretScanProgress): void => callbacks.onProgress?.(progress)

    // 先确认是 git 仓库：空仓库要返回空结果，而不是把 `git log` 的 fatal 当失败
    const inside = await this.executor.execGit(
      projectPath,
      ["rev-parse", "--is-inside-work-tree"],
      signal,
      META_TIMEOUT_MS,
    ).catch((error: unknown) => {
      if (isCanceledError(error, signal)) throw new Error("操作已取消")
      throw new Error(`无法读取仓库：${getErrorMessage(error) || "路径无效或不是 Git 仓库"}`)
    })
    if (inside.trim() !== "true") throw new Error("目标路径不是 Git 仓库")

    emit({ phase: "count", scannedCommits: 0, totalCommits: 0, findings: 0 })
    const totalCommits = await this.countCommits(projectPath, signal)
    if (totalCommits === 0) {
      return {
        findings: [],
        scannedCommits: 0,
        totalCommits: 0,
        scope,
        truncated: false,
        limitReached: false,
        empty: true,
        durationMs: Date.now() - startedAt,
        scannedAt: new Date().toISOString(),
      }
    }

    const effectiveTotal = maxCommits > 0 ? Math.min(totalCommits, maxCommits) : totalCommits

    const collector = new SecretCollector(maxFindings, options.markerKey)
    let scannedCommits = 0
    let skippedLongLines = 0
    /** 跳过的二进制/超大文件（按路径去重，避免同一文件多个提交重复计数） */
    const skippedBinaryFiles = new Set<string>()
    const skippedLargeFiles = new Set<string>()
    /**
     * 当前文件已累计的新增内容字节数与是否已触顶。
     * `git log -p` 只给出新增行，无法得到整文件大小，因此这是「单文件新增内容」口径；
     * 按 UTF-8 字节计（`Buffer.byteLength`），与界面上「2MB / 256KB」的文案一致。
     */
    let currentFileBytes = 0
    let skippingCurrentFile = false
    let lastEmitAt = 0
    let currentCommit: SecretCommitMeta | null = null

    const report = (force = false): void => {
      const now = Date.now()
      if (!force && now - lastEmitAt < PROGRESS_INTERVAL_MS && scannedCommits % PROGRESS_COMMIT_STEP !== 0) return
      lastEmitAt = now
      emit({
        phase: "scan",
        scannedCommits,
        totalCommits: effectiveTotal,
        findings: collector.size,
      })
    }

    const addMatch = (ruleMatch: ReturnType<typeof matchSecretLine>[number], path: string, line: number): void => {
      if (!currentCommit) return
      const ok = collector.add(ruleMatch, {
        path,
        line,
        commit: currentCommit.hash,
        commitSubject: currentCommit.subject,
        author: currentCommit.author,
        committedAt: currentCommit.committedAt,
      })
      if (!ok) throw new SecretScanCapReached()
    }

    // parser 闭包不暴露「当前路径」，用可变量在 onFile 写入，供 onAddedLine 使用
    let currentPath = ""
    const parser = createSecretLogParser({
      onCommit: (meta) => {
        currentCommit = meta
        currentPath = ""
        scannedCommits++
        report()
      },
      onFile: (path) => {
        currentPath = path
        currentFileBytes = 0
        skippingCurrentFile = false
        const pathMatch = matchSecretPath(path)
        if (pathMatch) addMatch(pathMatch, path, 0)
      },
      onBinaryFile: (path) => {
        // 二进制文件没有可读行，只记数量；路径级规则已在 onFile 里判过
        skippedBinaryFiles.add(path)
      },
      onAddedLine: (line, lineNo) => {
        // 单文件新增内容超过上限：停止后续匹配，保留已发现的命中
        if (skippingCurrentFile) return
        // 压缩 bundle 的单行可能有几 MB：跳过并计数，避免正则把渲染线程钉死
        const lineBytes = Buffer.byteLength(line, "utf8")
        if (lineBytes > SECRET_SCAN_MAX_MATCH_LINE) {
          skippedLongLines++
          return
        }
        currentFileBytes += lineBytes + 1
        if (currentFileBytes > SECRET_SCAN_MAX_FILE_BYTES) {
          skippingCurrentFile = true
          if (currentPath) skippedLargeFiles.add(currentPath)
          return
        }
        const matches = matchSecretLine(line)
        for (const ruleMatch of matches) addMatch(ruleMatch, currentPath, lineNo)
      },
    })

    emit({ phase: "scan", scannedCommits: 0, totalCommits: effectiveTotal, findings: 0 })
    let limitReached = false
    try {
      await this.executor.execGitLines(projectPath, buildLogArgs(maxCommits), {
        onLine: parser.feed,
        signal,
        timeoutMs: SECRET_SCAN_TIMEOUT_MS,
        maxLineLength: SECRET_SCAN_MAX_LINE_LENGTH,
      })
    } catch (error: unknown) {
      if (error instanceof SecretScanCapReached) {
        limitReached = true
      } else if (isCanceledError(error, signal)) {
        throw new Error("操作已取消")
      } else if (isLineTooLong(error)) {
        throw new Error("扫描中止：仓库中存在超长单行文件（>8MB），可改用「最近 2000 个提交」或拆分仓库后重试")
      } else {
        throw error
      }
    }

    const findings = collector.findings()
    if (findings.length > 0) {
      emit({ phase: "head", scannedCommits, totalCommits: effectiveTotal, findings: findings.length })
      await this.attachHeadPresence(projectPath, findings, signal).catch((error: unknown) => {
        if (isCanceledError(error, signal)) throw new Error("操作已取消")
        // HEAD 复查只是附加事实：失败不阻断主结果
      })
    }

    return {
      findings,
      scannedCommits,
      totalCommits,
      scope,
      truncated: maxCommits > 0 && totalCommits > maxCommits,
      limitReached,
      empty: false,
      skippedLongLines,
      skippedBinaryFiles: skippedBinaryFiles.size,
      skippedLargeFiles: skippedLargeFiles.size,
      durationMs: Date.now() - startedAt,
      scannedAt: new Date().toISOString(),
    }
  }

  /** `rev-list --count --all --no-merges`（失败返回 0，由调用方按空仓库处理） */
  private async countCommits(projectPath: string, signal?: AbortSignal): Promise<number> {
    const raw = await this.executor.execGit(
      projectPath,
      ["rev-list", "--count", "--all", "--no-merges"],
      signal,
      META_TIMEOUT_MS,
    ).catch((error: unknown) => {
      if (isCanceledError(error, signal)) throw new Error("操作已取消")
      return ""
    })
    const count = Number(raw.trim())
    return Number.isFinite(count) && count > 0 ? count : 0
  }

  /**
   * 标记「命中的内容是否仍在 HEAD」。
   *
   * 只读 HEAD 树里出现过的路径，且限制文件数与体积：这是 BFG 的已知坑
   * （默认保护最新提交，HEAD 里的命中本轮清不掉），值得提示，但不该为它再扫一遍全历史。
   */
  private async attachHeadPresence(
    projectPath: string,
    findings: SecretFinding[],
    signal?: AbortSignal,
  ): Promise<void> {
    const wantedPaths = new Set(findings.map((finding) => finding.path).filter(Boolean))
    if (wantedPaths.size === 0) return
    // 文件级命中按 basename 判定（BFG --delete-files 也是按名匹配）：HEAD 里同名文件换个目录也算仍在
    const deleteBasenames = new Set(findings
      .filter((finding) => finding.action === "deleteFile" && !!finding.deleteFileGlob)
      .map((finding) => finding.deleteFileGlob as string))

    /** HEAD 树里相关路径 → 字节数 */
    const headSizes = new Map<string, number>()
    await this.executor.execGitLines(projectPath, ["ls-tree", "-r", "-l", "HEAD"], {
      signal,
      timeoutMs: META_TIMEOUT_MS,
      onLine: (line) => {
        const parsed = parseLsTreeLine(line)
        if (!parsed || parsed.type !== "blob") return
        if (!wantedPaths.has(parsed.path) && !deleteBasenames.has(basenameOf(parsed.path))) return
        if (Number.isFinite(parsed.size)) headSizes.set(parsed.path, parsed.size)
      },
    })

    const inHead = new Set<string>()
    // 文件级命中：HEAD 里任意同名文件都算「仍在」（BFG 按名删除）
    const headBasenames = new Set([...headSizes.keys()].map(basenameOf))
    for (const finding of findings) {
      if (finding.action !== "deleteFile" || !finding.deleteFileGlob) continue
      if (headBasenames.has(finding.deleteFileGlob)) inHead.add(finding.id)
    }

    // 内容级命中：按路径读 HEAD 内容，再跑一遍规则比对指纹
    const knownIds = new Set(findings.map((finding) => finding.id))
    const readPaths = [...new Set(findings
      .filter((finding) => finding.action !== "deleteFile" && !!finding.path)
      .map((finding) => finding.path))]
      .filter((path) => {
        const size = headSizes.get(path)
        return size !== undefined && size <= SECRET_SCAN_HEAD_MAX_BYTES
      })
      .slice(0, SECRET_SCAN_HEAD_MAX_FILES)

    const scanContent = (content: string): void => {
      for (const line of content.split("\n")) {
        if (line.length > SECRET_SCAN_MAX_MATCH_LINE) continue
        for (const match of matchSecretLine(line)) {
          const id = secretFingerprint(match.ruleId, match.raw)
          if (knownIds.has(id)) inHead.add(id)
        }
      }
    }

    // cat-file --batch 以换行分隔请求，路径含换行时退回单文件 git show。
    const batchPaths = readPaths.filter((path) => !/[\r\n]/.test(path))
    const remainingPaths = readPaths.filter((path) => /[\r\n]/.test(path))
    if (batchPaths.length > 0) {
      if (signal?.aborted) throw new Error("操作已取消")
      let objects: ReturnType<typeof parseCatFileBatch> | null = null
      try {
        const input = `${batchPaths.map((path) => `HEAD:${path}`).join("\n")}\n`
        const raw = await this.executor.execGitStreaming(
          projectPath,
          ["cat-file", "--batch"],
          input,
          { timeoutMs: META_TIMEOUT_MS, signal },
        )
        objects = parseCatFileBatch(raw)
      } catch (error: unknown) {
        if (isCanceledError(error, signal)) throw new Error("操作已取消")
        // 批量读取失败时退回逐文件读取，保持 HEAD 复核「尽力而为」的建议性语义
      }
      if (objects) {
        for (let i = 0; i < batchPaths.length; i++) {
          const object = objects[i]
          if (!object) {
            // 截断/异常响应未配对：该路径按单文件路径补读
            remainingPaths.push(batchPaths[i])
            continue
          }
          if (object.type !== "blob" || !object.content) continue
          scanContent(object.content.toString("utf8"))
        }
      } else {
        remainingPaths.push(...batchPaths)
      }
    }

    for (const path of remainingPaths) {
      if (signal?.aborted) throw new Error("操作已取消")
      let content = ""
      try {
        content = await this.executor.execGit(projectPath, ["show", `HEAD:${path}`], signal, META_TIMEOUT_MS)
      } catch (error: unknown) {
        if (isCanceledError(error, signal)) throw new Error("操作已取消")
        continue
      }
      scanContent(content)
    }

    for (const finding of findings) {
      if (inHead.has(finding.id)) finding.inHead = true
    }
  }
}

/** `git log` 参数：`-c` 必须在子命令前；--no-ext-diff/--no-textconv 防止执行仓库配置的外部驱动 */
export function buildLogArgs(maxCommits = 0): string[] {
  const args = [
    "-c", "color.ui=false",
    "-c", "diff.noprefix=false",
    "-c", "diff.mnemonicPrefix=false",
    "-c", "log.showSignature=false",
    "log",
    "--all",
    "--no-merges",
    "--no-renames",
    "--unified=0",
    "--no-ext-diff",
    "--no-textconv",
    "--format=%x01%H%x02%an%x02%ae%x02%at%x02%s",
    "-p",
  ]
  if (maxCommits > 0) args.push("-n", String(maxCommits))
  return args
}

function clampInt(value: number | undefined, min: number, max: number, fallback: number): number {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, Math.floor(n)))
}

function isLineTooLong(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return /输出单行超过/.test(message)
}

function basenameOf(path: string): string {
  const slash = path.lastIndexOf("/")
  return slash >= 0 ? path.slice(slash + 1) : path
}
