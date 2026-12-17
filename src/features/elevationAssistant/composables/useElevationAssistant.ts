/**
 * 提权助手 - 面板共享状态与动作
 *
 * 负责：加载工具、诊断、创建/重建/删除快捷方式、扫描本机程序、以管理员身份运行、当前权限刷新。
 * 诊断结果只存在内存；持久化仅包含工具元数据与快捷方式路径。
 *
 * 并发模型：
 * - 工具级 busyIds 锁住同一工具的所有操作（UI 也据此禁用按钮）；
 * - 状态事务 runState 串行所有修改 tools / 快捷方式记录 / 持久化的段落，长耗时 shell 调用放在事务外；
 * - 文件操作前用 reservedPaths 预留可预测的目标路径，避免两个操作同时覆盖同一 .lnk。
 */
import type { Plugin } from "siyuan"
import type { WindowsShellService } from "../managers/WindowsShell"
import type {
  CreateShortcutOutcome,
  ElevationTool,
  PermissionDiagnosis,
  PrivilegeResult,
  ProgramCandidate,
  ProgramScanOutcome,
  RunOutcome,
  ShortcutRecord,
  ShortcutStatus,
  ToolDraft,
} from "../types"
import type { ShortcutRebuildPlan } from "../utils/rebuildPlan"
import {
  onUnmounted,
  reactive,
  ref,
} from "vue"
import { getNodeModules } from "@/utils/nodeModules"
import { runWithConcurrency } from "@/utils/s3/concurrency"
import {
  createFailedDiagnosis,
  diagnoseExecutable,
} from "../managers/diagnostics"
import {
  deleteShortcutFile,
  inspectShortcut,
} from "../managers/shortcutFiles"
import { ElevationAssistantStorage } from "../types/storage"
import {
  planProgramAdditions,
  suggestProgramName,
} from "../utils/programs"
import { planShortcutRebuild } from "../utils/rebuildPlan"
import {
  normalizeShortcutName,
  validateShortcutName,
} from "../utils/shortcut"
import {
  createToolId,
  findShortcutOwner,
  MAX_SHORTCUTS_PER_TOOL,
  MAX_TOOLS,
} from "../utils/tools"
import {
  clampArguments,
  defaultWorkingDir,
  isAbsoluteWindowsPath,
  normalizeTargetPath,
  validateCustomDirInput,
  validateTargetPathInput,
  validateWorkingDirInput,
  windowsDirname,
} from "../utils/validation"

export interface CreateToolResult {
  ok: boolean
  error?: string
  tool?: ElevationTool
  shortcut?: CreateShortcutOutcome
}

export interface UpdateToolResult {
  ok: boolean
  error?: string
  /** 失败类别：conflict 表示需要用户确认覆盖后才能重试 */
  code?: "conflict" | "saveFailed" | "toolMissing" | "toolBusy"
  /** 冲突的目标路径（供确认文案展示） */
  conflicts?: string[]
  shortcutResults?: CreateShortcutOutcome[]
  /** 编辑时选择的位置尚无记录，调用方需要在成功后创建该位置快捷方式 */
  needsCreateAtLocation?: boolean
}

export interface DeleteToolResult {
  ok: boolean
  failures: { path: string, error?: string }[]
  /** 因快捷方式删除失败或保存失败而保留工具时为 true */
  retained: boolean
  error?: string
}

export interface AddProgramsResult {
  ok: boolean
  added: number
  duplicates: number
  overflow: number
  error?: string
}

export interface ElevationAssistantStorageLike {
  loadTools: () => Promise<ElevationTool[]>
  saveTools: (tools: readonly ElevationTool[]) => Promise<boolean>
}

export interface UseElevationAssistantOptions {
  plugin: Plugin
  shell: WindowsShellService
  i18n: Record<string, string>
  /** 测试可注入内存存储；生产默认 ElevationAssistantStorage */
  storage?: ElevationAssistantStorageLike
}

interface StateSnapshot {
  tools: ElevationTool[]
  diagnoses: Map<string, PermissionDiagnosis>
  shortcutStatuses: Map<string, ShortcutStatus>
}

function cloneTool(tool: ElevationTool): ElevationTool {
  return {
    ...tool,
    shortcuts: tool.shortcuts.map((record) => ({ ...record })),
  }
}

function joinShortcutPath(dir: string, fileName: string): string {
  if (!dir) return `${fileName}.lnk`
  return /[\\/]$/.test(dir) ? `${dir}${fileName}.lnk` : `${dir}\\${fileName}.lnk`
}

export function useElevationAssistant(options: UseElevationAssistantOptions) {
  const storage: ElevationAssistantStorageLike = options.storage
    ?? new ElevationAssistantStorage(options.plugin)
  const tools = ref<ElevationTool[]>([])
  const diagnoses = reactive(new Map<string, PermissionDiagnosis>())
  const shortcutStatuses = reactive(new Map<string, ShortcutStatus>())
  /** 操作锁：创建/更新/删除/运行/检测同一工具时互斥 */
  const busyIds = reactive(new Set<string>())
  /** 仅表示「正在读取诊断」，与操作锁分离，避免刷新时禁用按钮 */
  const diagnosingIds = reactive(new Set<string>())
  const diagnosingCounts = new Map<string, number>()
  const reservedPaths = new Set<string>()
  const loading = ref(false)
  const refreshing = ref(false)
  const scanning = ref(false)
  const addingPrograms = ref(false)
  const privilege = ref<PrivilegeResult | null>(null)
  const privilegeLoading = ref(false)
  const saveError = ref("")
  let disposed = false
  let stateChain: Promise<unknown> = Promise.resolve()

  const i18n = options.i18n
  const shell = options.shell

  /** 串行状态事务：所有改 tools / 持久化的段落都在这里排队 */
  function runState<T>(task: () => Promise<T> | T): Promise<T> {
    const run = stateChain.then(task, task)
    stateChain = run.then(() => undefined, () => undefined)
    return run
  }

  function diagnosisFor(toolId: string): PermissionDiagnosis | undefined {
    return diagnoses.get(toolId)
  }

  function shortcutStatusFor(path: string): ShortcutStatus | undefined {
    return shortcutStatuses.get(path.toLowerCase())
  }

  function isBusy(toolId: string): boolean {
    return busyIds.has(toolId)
  }

  function isDiagnosing(toolId: string): boolean {
    return diagnosingIds.has(toolId)
  }

  function errorText(key: string): string {
    return i18n[key] || key
  }

  function acquire(toolId: string): boolean {
    if (disposed || busyIds.has(toolId)) return false
    busyIds.add(toolId)
    return true
  }

  function release(toolId: string): void {
    busyIds.delete(toolId)
  }

  function beginDiagnosing(toolId: string): void {
    const count = (diagnosingCounts.get(toolId) ?? 0) + 1
    diagnosingCounts.set(toolId, count)
    diagnosingIds.add(toolId)
  }

  function endDiagnosing(toolId: string): void {
    const count = (diagnosingCounts.get(toolId) ?? 0) - 1
    if (count > 0) {
      diagnosingCounts.set(toolId, count)
      return
    }
    diagnosingCounts.delete(toolId)
    diagnosingIds.delete(toolId)
  }

  function findTool(toolId: string): ElevationTool | undefined {
    return tools.value.find((item) => item.id === toolId)
  }

  function captureState(): StateSnapshot {
    return {
      tools: tools.value.map(cloneTool),
      diagnoses: new Map(diagnoses),
      shortcutStatuses: new Map(shortcutStatuses),
    }
  }

  function restoreState(snapshot: StateSnapshot): void {
    tools.value = snapshot.tools.map(cloneTool)
    diagnoses.clear()
    for (const [id, diagnosis] of snapshot.diagnoses) diagnoses.set(id, diagnosis)
    shortcutStatuses.clear()
    for (const [path, status] of snapshot.shortcutStatuses) shortcutStatuses.set(path, status)
  }

  function setToolFirst(toolId: string): void {
    const live = findTool(toolId)
    if (!live) return
    tools.value = [live, ...tools.value.filter((item) => item.id !== toolId)]
      .sort((a, b) => b.updatedAt - a.updatedAt)
  }

  /** 仅可在 runState 事务内调用：写盘并维护 saveError */
  async function persistState(): Promise<boolean> {
    try {
      const ok = await storage.saveTools(tools.value)
      saveError.value = ok ? "" : errorText("saveFailed")
      return ok
    } catch (error) {
      saveError.value = error instanceof Error ? error.message : String(error)
      return false
    }
  }

  function reservePaths(paths: readonly string[]): string[] | null {
    const keys = [...new Set(paths.map((path) => path.toLowerCase()))]
    if (keys.some((key) => reservedPaths.has(key))) return null
    for (const key of keys) reservedPaths.add(key)
    return keys
  }

  function releaseReserved(keys: readonly string[]): void {
    for (const key of keys) reservedPaths.delete(key)
  }

  /** 尽量在执行 PowerShell 前推断目标快捷方式完整路径（用于预留/避免抢写） */
  function predictShortcutPath(
    location: ToolDraft["location"],
    customDir: string,
    fileName: string,
  ): string | null {
    if (location === "custom") {
      const dir = normalizeTargetPath(customDir)
      if (!dir || !isAbsoluteWindowsPath(dir)) return null
      return joinShortcutPath(dir, fileName)
    }
    for (const tool of tools.value) {
      for (const record of tool.shortcuts) {
        if (record.location !== location) continue
        const dir = windowsDirname(record.path)
        if (dir) return joinShortcutPath(dir, fileName)
      }
    }
    return null
  }

  async function existingPathSet(paths: readonly string[]): Promise<Set<string>> {
    const result = new Set<string>()
    const node = getNodeModules()
    if (!node || paths.length === 0) return result
    await Promise.all(paths.map(async (path) => {
      try {
        await node.fs.promises.stat(path)
        result.add(path.toLowerCase())
      } catch {
        // 不存在或不可访问：预检阶段按不存在处理，真正创建时仍由文件系统判定
      }
    }))
    return result
  }

  async function validateDraft(draft: ToolDraft): Promise<string | null> {
    const nameError = validateShortcutName(draft.name)
    if (nameError === "empty") return errorText("nameRequired")
    if (nameError === "tooLong") return errorText("nameTooLong")
    if (nameError === "invalidChars") return errorText("nameInvalidChars")
    if (nameError === "reserved") return errorText("nameReserved")
    if (nameError === "trailing") return errorText("nameTrailing")

    const pathError = validateTargetPathInput(draft.path)
    if (pathError === "empty") return errorText("pathRequired")
    if (pathError === "notAbsolute") return errorText("pathNotAbsolute")
    if (pathError === "notExe") return errorText("pathNotExe")
    if (pathError === "tooLong") return errorText("pathTooLong")

    const workDirError = validateWorkingDirInput(draft.workingDir)
    if (workDirError === "notAbsolute") return errorText("workDirNotAbsolute")
    if (workDirError === "tooLong") return errorText("workDirTooLong")

    if (draft.location === "custom") {
      const customDir = normalizeTargetPath(draft.customDir)
      if (!customDir) return errorText("customDirRequired")
      const customError = validateCustomDirInput(customDir)
      if (customError === "notAbsolute") return errorText("customDirNotAbsolute")
      if (customError === "tooLong") return errorText("pathTooLong")
    }

    const node = getNodeModules()
    if (!node) return errorText("envNotSupported")
    try {
      const target = normalizeTargetPath(draft.path)
      const stat = await node.fs.promises.stat(target)
      if (!stat.isFile()) return errorText("pathNotFile")
    } catch {
      return errorText("pathMissing")
    }

    if (normalizeTargetPath(draft.workingDir)) {
      try {
        const dirStat = await node.fs.promises.stat(normalizeTargetPath(draft.workingDir))
        if (!dirStat.isDirectory()) return errorText("workDirNotDir")
      } catch {
        return errorText("workDirMissing")
      }
    }

    if (draft.location === "custom") {
      const customDir = normalizeTargetPath(draft.customDir)
      try {
        const customStat = await node.fs.promises.stat(customDir)
        if (!customStat.isDirectory()) return errorText("customDirNotDir")
      } catch {
        return errorText("customDirMissing")
      }
    }

    return null
  }

  async function refreshPrivilege(): Promise<void> {
    if (privilegeLoading.value) return
    privilegeLoading.value = true
    try {
      const result = await shell.getPrivilegeStatus()
      // 面板已卸载时不再写入：组件销毁后更新状态没有意义，也避免持在旧实例上
      if (disposed) return
      privilege.value = result
    } finally {
      privilegeLoading.value = false
    }
  }

  /** 统一的诊断入口：所有调用方（列表 / 编辑器 / 临时检测 / 扫描）共用 */
  async function diagnosePath(path: string): Promise<PermissionDiagnosis> {
    const target = normalizeTargetPath(path)
    if (!target) return createFailedDiagnosis("Empty target path", "")
    try {
      const diagnosis = await diagnoseExecutable(target)
      return {
        ...diagnosis,
        targetPath: target,
      }
    } catch (error) {
      return createFailedDiagnosis(error, target)
    }
  }

  /**
   * 读取某工具所有快捷方式状态，并在状态事务内应用（仅当状态有效存在时同步提权标记）。
   * 调用方必须已持有该工具 busy 锁（或工具是刚创建的独占对象）。
   */
  async function refreshShortcutStatusesFor(tool: ElevationTool): Promise<boolean> {
    const statuses = new Map<string, ShortcutStatus>()
    const paths = tool.shortcuts.map((record) => record.path)
    await runWithConcurrency(paths, 4, async (path) => {
      if (disposed) return
      const status = await inspectShortcut(path)
      if (disposed) return
      statuses.set(path.toLowerCase(), status)
    })
    if (disposed || statuses.size === 0) return false
    return runState(async () => {
      const live = findTool(tool.id)
      if (!live) return false
      const before = captureState()
      let changed = false
      for (const record of live.shortcuts) {
        const key = record.path.toLowerCase()
        const status = statuses.get(key)
        if (!status) continue
        shortcutStatuses.set(key, status)
        // 只有确认存在且有效时才同步提权标记；未检测/无法检测不覆盖用户意图
        if (status.state === "exists" && status.valid && status.runAsAdmin !== record.runAsAdmin) {
          record.runAsAdmin = status.runAsAdmin
          changed = true
        }
      }
      if (changed && !(await persistState())) {
        restoreState(before)
        return false
      }
      return changed
    })
  }

  /**
   * 诊断指定工具并刷新其快捷方式状态。调用方必须已持有该工具 busy 锁。
   */
  async function diagnoseAndRefreshTool(toolId: string): Promise<void> {
    const tool = findTool(toolId)
    if (!tool || disposed) return
    const target = tool.path
    beginDiagnosing(toolId)
    try {
      const diagnosis = await diagnosePath(target)
      if (disposed) return
      const applied = await runState(async () => {
        const live = findTool(toolId)
        if (!live || live.path !== target) return false
        diagnoses.set(toolId, diagnosis)
        return true
      })
      if (!applied || disposed) return
      const live = findTool(toolId)
      if (!live) return
      await refreshShortcutStatusesFor(live)
    } finally {
      endDiagnosing(toolId)
    }
  }

  async function refreshAll(): Promise<void> {
    if (refreshing.value) return
    refreshing.value = true
    try {
      const ids = tools.value.map((tool) => tool.id)
      await runWithConcurrency(ids, 4, async (toolId) => {
        if (disposed) return
        if (!acquire(toolId)) return
        try {
          await diagnoseAndRefreshTool(toolId)
        } finally {
          release(toolId)
        }
      })
    } finally {
      refreshing.value = false
    }
  }

  async function load(): Promise<void> {
    if (loading.value) return
    loading.value = true
    try {
      const loaded = await storage.loadTools()
      if (disposed) return
      await runState(() => {
        tools.value = loaded
        diagnoses.clear()
        shortcutStatuses.clear()
      })
      await Promise.all([
        refreshAll(),
        refreshPrivilege(),
      ])
    } catch (error) {
      saveError.value = error instanceof Error ? error.message : String(error)
    } finally {
      loading.value = false
    }
  }

  async function createTool(draft: ToolDraft, createShortcut: boolean): Promise<CreateToolResult> {
    const error = await validateDraft(draft)
    if (error) {
      return {
        ok: false,
        error,
      }
    }
    if (disposed) {
      return {
        ok: false,
        error: errorText("operationInProgress"),
      }
    }

    const now = Date.now()
    const path = normalizeTargetPath(draft.path)
    const tool: ElevationTool = {
      id: createToolId(),
      name: normalizeShortcutName(draft.name),
      path,
      args: clampArguments(draft.args),
      workingDir: normalizeTargetPath(draft.workingDir) || defaultWorkingDir(path),
      requireAdmin: draft.requireAdmin,
      shortcuts: [],
      createdAt: now,
      updatedAt: now,
    }
    if (!acquire(tool.id)) {
      return {
        ok: false,
        error: errorText("toolBusy"),
      }
    }
    try {
      const inserted = await runState(async () => {
        if (tools.value.length >= MAX_TOOLS) {
          return {
            ok: false as const,
            error: errorText("toolLimitReached"),
          }
        }
        const before = captureState()
        tools.value = [tool, ...tools.value]
        if (!(await persistState())) {
          restoreState(before)
          return {
            ok: false as const,
            error: errorText("saveFailed"),
          }
        }
        return {
          ok: true as const,
        }
      })
      if (!inserted.ok) return inserted

      await diagnoseAndRefreshTool(tool.id)
      if (disposed) {
        return {
          ok: false,
          error: errorText("operationInProgress"),
        }
      }
      if (!createShortcut) {
        return {
          ok: true,
          tool,
        }
      }

      const shortcut = await createShortcutForCore(tool.id, {
        location: draft.location,
        customDir: draft.customDir,
        overwrite: false,
      })
      return {
        ok: true,
        tool,
        shortcut,
      }
    } finally {
      release(tool.id)
    }
  }

  async function updateTool(
    toolId: string,
    draft: ToolDraft,
    rebuildShortcuts: boolean,
    options: { overwrite?: boolean } = {},
  ): Promise<UpdateToolResult> {
    const initial = findTool(toolId)
    if (!initial) {
      return {
        ok: false,
        code: "toolMissing",
        error: errorText("toolMissing"),
      }
    }
    if (!acquire(toolId)) {
      return {
        ok: false,
        code: "toolBusy",
        error: errorText("toolBusy"),
      }
    }
    const reserved: string[] = []
    try {
      const error = await validateDraft(draft)
      if (error) {
        return {
          ok: false,
          error,
        }
      }
      if (disposed) {
        return {
          ok: false,
          error: errorText("operationInProgress"),
        }
      }

      const path = normalizeTargetPath(draft.path)
      const nextName = normalizeShortcutName(draft.name)
      const args = clampArguments(draft.args)
      const workingDir = normalizeTargetPath(draft.workingDir) || defaultWorkingDir(path)

      let plan: ShortcutRebuildPlan | null = null
      if (rebuildShortcuts) {
        const current = findTool(toolId)
        if (!current) {
          return {
            ok: false,
            code: "toolMissing",
            error: errorText("toolMissing"),
          }
        }
        const records = current.shortcuts.map((record) => ({ ...record }))
        const probe = planShortcutRebuild({
          records,
          fileName: nextName,
          toolId,
          tools: tools.value,
          location: draft.location,
          customDir: draft.customDir,
        })
        const candidates = probe.items
          .filter((item) => !item.samePath && !item.ownedByOtherToolId)
          .map((item) => item.nextPath)
        const existingPaths = await existingPathSet(candidates)
        if (disposed) {
          return {
            ok: false,
            error: errorText("operationInProgress"),
          }
        }
        plan = planShortcutRebuild({
          records,
          fileName: nextName,
          toolId,
          tools: tools.value,
          existingPaths,
          location: draft.location,
          customDir: draft.customDir,
        })
        const busyOwner = plan.items.find((item) => {
          const ownerId = item.ownedByOtherToolId
          return !!ownerId && busyIds.has(ownerId)
        })
        if (busyOwner) {
          return {
            ok: false,
            code: "toolBusy",
            error: errorText("operationInProgress"),
          }
        }
        if (plan.conflicts.length > 0 && !options.overwrite) {
          return {
            ok: false,
            code: "conflict",
            error: errorText("overwriteTitle"),
            conflicts: plan.conflicts.map((item) => item.nextPath),
          }
        }
      }

      const saveFailure = await runState(async (): Promise<string | null> => {
        const live = findTool(toolId)
        if (!live) return "toolMissing"
        const before = captureState()
        live.name = nextName
        live.path = path
        live.args = args
        live.workingDir = workingDir
        live.requireAdmin = draft.requireAdmin
        live.updatedAt = Date.now()
        setToolFirst(toolId)
        if (!(await persistState())) {
          restoreState(before)
          return "saveFailed"
        }
        return null
      })
      if (saveFailure) {
        return {
          ok: false,
          code: saveFailure === "saveFailed" ? "saveFailed" : undefined,
          error: errorText(saveFailure),
        }
      }
      if (disposed) {
        return {
          ok: false,
          error: errorText("operationInProgress"),
        }
      }
      // 工具元数据已保存：刷新诊断（路径可能改变）与快捷方式状态
      await diagnoseAndRefreshTool(toolId)
      if (disposed) {
        return {
          ok: false,
          error: errorText("operationInProgress"),
        }
      }

      const needsCreateAtLocation = rebuildShortcuts && !!plan?.createAtLocation
      if (!rebuildShortcuts || !plan || plan.items.length === 0) {
        return {
          ok: true,
          needsCreateAtLocation,
        }
      }

      const keys = reservePaths(plan.items.map((item) => item.nextPath))
      if (!keys) {
        return {
          ok: false,
          code: "toolBusy",
          error: errorText("operationInProgress"),
          needsCreateAtLocation,
        }
      }
      reserved.push(...keys)

      const shortcutResults: CreateShortcutOutcome[] = []
      for (const item of plan.items) {
        if (disposed) {
          return {
            ok: false,
            error: errorText("operationInProgress"),
            shortcutResults,
          }
        }
        const beforeShell = findTool(toolId)
        if (!beforeShell) {
          return {
            ok: false,
            code: "toolMissing",
            error: errorText("toolMissing"),
            shortcutResults,
          }
        }
        if (!beforeShell.shortcuts.some((record) => record.path.toLowerCase() === item.oldPath.toLowerCase())) {
          continue
        }
        const itemOwnerId = item.ownedByOtherToolId
        if (itemOwnerId && busyIds.has(itemOwnerId)) {
          return {
            ok: false,
            code: "toolBusy",
            error: errorText("operationInProgress"),
            shortcutResults,
          }
        }
        const overwrite = item.samePath || (options.overwrite === true && item.needsConfirm)
        const result = await shell.createShortcut({
          fileName: nextName,
          targetPath: path,
          args,
          workingDir,
          location: "custom",
          customDir: windowsDirname(item.oldPath),
          runAsAdmin: draft.requireAdmin,
          overwrite,
        })
        shortcutResults.push(result)
        if (!result.ok) continue
        if (disposed) {
          return {
            ok: false,
            error: errorText("operationInProgress"),
            shortcutResults,
          }
        }

        const commit = await runState(async (): Promise<{
          error: string | null
          oldPath: string | null
        }> => {
          const live = findTool(toolId)
          if (!live) return {
            error: "toolMissing",
            oldPath: null,
          }
          const liveRecord = live.shortcuts.find(
            (record) => record.path.toLowerCase() === item.oldPath.toLowerCase(),
          )
          if (!liveRecord) return {
            error: null,
            oldPath: null,
          }
          const before = captureState()
          const oldKey = item.oldPath.toLowerCase()
          const newKey = result.path.toLowerCase()
          let oldPath: string | null = null
          const previousOwner = findShortcutOwner(tools.value, result.path, toolId)
          if (previousOwner) {
            previousOwner.shortcuts = previousOwner.shortcuts.filter(
              (record) => record.path.toLowerCase() !== newKey,
            )
            previousOwner.updatedAt = Date.now()
          }
          if (newKey !== oldKey) {
            shortcutStatuses.delete(oldKey)
            liveRecord.path = result.path
            oldPath = item.oldPath
          }
          liveRecord.runAsAdmin = result.runAsAdmin
          live.updatedAt = Date.now()
          shortcutStatuses.set(newKey, {
            state: "exists",
            valid: true,
            runAsAdmin: result.runAsAdmin,
          })
          if (!(await persistState())) {
            restoreState(before)
            return {
              error: "saveFailed",
              oldPath: null,
            }
          }
          return {
            error: null,
            oldPath,
          }
        })
        if (commit.error) {
          return {
            ok: false,
            code: commit.error === "saveFailed" ? "saveFailed" : undefined,
            error: errorText(commit.error),
            shortcutResults,
          }
        }
        if (commit.oldPath) {
          await deleteShortcutFile(commit.oldPath)
          shortcutStatuses.delete(commit.oldPath.toLowerCase())
        }
      }
      return {
        ok: true,
        shortcutResults,
        needsCreateAtLocation,
      }
    } finally {
      releaseReserved(reserved)
      release(toolId)
    }
  }

  async function createShortcutForCore(
    toolId: string,
    opts: { location: ToolDraft["location"], customDir: string, overwrite: boolean },
  ): Promise<CreateShortcutOutcome> {
    const tool = findTool(toolId)
    if (!tool) {
      return {
        ok: false,
        kind: "unknown",
        message: errorText("toolMissing"),
      }
    }
    // 达到上限时拒绝创建：不生成文件、也不静默淘汰旧记录
    if (tool.shortcuts.length >= MAX_SHORTCUTS_PER_TOOL) {
      return {
        ok: false,
        kind: "limit",
        message: errorText("shortcutLimitReached"),
      }
    }

    const fileName = normalizeShortcutName(tool.name)
    const predicted = predictShortcutPath(opts.location, opts.customDir, fileName)
    let reservedKey: string | null = null
    if (predicted) {
      const owner = findShortcutOwner(tools.value, predicted, toolId)
      if (owner && busyIds.has(owner.id)) {
        return {
          ok: false,
          kind: "unknown",
          message: errorText("operationInProgress"),
        }
      }
      const key = predicted.toLowerCase()
      if (reservedPaths.has(key)) {
        return {
          ok: false,
          kind: "unknown",
          message: errorText("operationInProgress"),
        }
      }
      reservedPaths.add(key)
      reservedKey = key
    }

    try {
      const result = await shell.createShortcut({
        fileName,
        targetPath: tool.path,
        args: tool.args,
        workingDir: tool.workingDir || defaultWorkingDir(tool.path),
        location: opts.location,
        customDir: normalizeTargetPath(opts.customDir),
        runAsAdmin: tool.requireAdmin,
        overwrite: opts.overwrite,
      })
      if (!result.ok) return result
      if (disposed) {
        return {
          ok: false,
          kind: "unknown",
          message: `${errorText("operationInProgress")} ${result.path}`,
        }
      }

      return await runState(async (): Promise<CreateShortcutOutcome> => {
        const live = findTool(toolId)
        if (!live) {
          return {
            ok: false,
            kind: "unknown",
            message: `${errorText("toolMissing")} ${result.path}`,
          }
        }
        const previousOwner = findShortcutOwner(tools.value, result.path, toolId)
        if (previousOwner && busyIds.has(previousOwner.id)) {
          return {
            ok: false,
            kind: "unknown",
            message: `${errorText("operationInProgress")} ${result.path}`,
          }
        }
        const before = captureState()
        const targetKey = result.path.toLowerCase()
        if (previousOwner) {
          previousOwner.shortcuts = previousOwner.shortcuts.filter(
            (record) => record.path.toLowerCase() !== targetKey,
          )
          previousOwner.updatedAt = Date.now()
        }

        const existing = live.shortcuts.findIndex(
          (record) => record.path.toLowerCase() === targetKey,
        )
        const record: ShortcutRecord = {
          path: result.path,
          location: opts.location,
          runAsAdmin: result.runAsAdmin,
          createdAt: Date.now(),
        }
        if (existing >= 0) {
          live.shortcuts[existing] = record
        } else {
          live.shortcuts = [record, ...live.shortcuts]
        }
        live.updatedAt = Date.now()
        shortcutStatuses.set(targetKey, {
          state: "exists",
          valid: true,
          runAsAdmin: record.runAsAdmin,
        })

        if (!(await persistState())) {
          restoreState(before)
          return {
            ok: false,
            kind: "unknown",
            message: `${errorText("shortcutSaveFailed")} ${result.path}`,
          }
        }
        return result
      })
    } finally {
      if (reservedKey) reservedPaths.delete(reservedKey)
    }
  }

  async function createShortcutFor(
    toolId: string,
    opts: { location: ToolDraft["location"], customDir: string, overwrite: boolean },
  ): Promise<CreateShortcutOutcome> {
    const tool = findTool(toolId)
    if (!tool) {
      return {
        ok: false,
        kind: "unknown",
        message: errorText("toolMissing"),
      }
    }
    if (!acquire(toolId)) {
      return {
        ok: false,
        kind: "unknown",
        message: errorText("toolBusy"),
      }
    }
    try {
      return await createShortcutForCore(toolId, opts)
    } finally {
      release(toolId)
    }
  }

  async function runTool(toolId: string): Promise<RunOutcome> {
    const tool = findTool(toolId)
    if (!tool) {
      return {
        ok: false,
        kind: "unknown",
        message: errorText("toolMissing"),
      }
    }
    if (!acquire(toolId)) {
      return {
        ok: false,
        kind: "unknown",
        message: errorText("toolBusy"),
      }
    }
    try {
      const result = await shell.runAsAdmin(
        tool.path,
        tool.args,
        tool.workingDir || defaultWorkingDir(tool.path),
      )
      if (result.ok && !disposed) {
        await runState(async () => {
          const live = findTool(toolId)
          if (!live) return
          live.lastRunAt = Date.now()
          live.updatedAt = Date.now()
          // 仅记录“最近运行”，保存失败不阻断运行结果，但会设置 saveError
          await persistState()
        })
      }
      return result
    } finally {
      release(toolId)
    }
  }

  async function deleteTool(toolId: string): Promise<DeleteToolResult> {
    const tool = findTool(toolId)
    if (!tool) {
      return {
        ok: false,
        failures: [],
        retained: false,
      }
    }
    if (!acquire(toolId)) {
      return {
        ok: false,
        failures: [],
        retained: true,
        error: errorText("toolBusy"),
      }
    }
    const reserved: string[] = []
    try {
      const keys = [...new Set(tool.shortcuts.map((record) => record.path.toLowerCase()))]
      if (keys.some((key) => reservedPaths.has(key))) {
        return {
          ok: false,
          failures: [],
          retained: true,
          error: errorText("operationInProgress"),
        }
      }
      for (const key of keys) reservedPaths.add(key)
      reserved.push(...keys)

      const failures: { path: string, error?: string }[] = []
      const removed = new Set<string>()
      for (const record of [...tool.shortcuts]) {
        if (disposed) break
        const result = await deleteShortcutFile(record.path)
        if (result.ok) {
          removed.add(record.path.toLowerCase())
        } else {
          failures.push({
            path: record.path,
            error: result.error,
          })
        }
      }

      return await runState(async (): Promise<DeleteToolResult> => {
        const live = findTool(toolId)
        if (!live) {
          return {
            ok: true,
            failures: [],
            retained: false,
          }
        }
        if (disposed) {
          return {
            ok: false,
            failures,
            retained: true,
            error: errorText("operationInProgress"),
          }
        }
        const before = captureState()
        if (failures.length > 0) {
          // 删除失败的 .lnk 仍是孤儿文件：保留工具与失败记录，用户可重试
          live.shortcuts = live.shortcuts.filter(
            (record) => !removed.has(record.path.toLowerCase()),
          )
          live.updatedAt = Date.now()
          for (const key of removed) shortcutStatuses.delete(key)
          if (!(await persistState())) {
            restoreState(before)
            return {
              ok: false,
              failures,
              retained: true,
              error: errorText("saveFailed"),
            }
          }
          return {
            ok: false,
            failures,
            retained: true,
          }
        }

        tools.value = tools.value.filter((item) => item.id !== toolId)
        diagnoses.delete(toolId)
        for (const key of removed) shortcutStatuses.delete(key)
        if (!(await persistState())) {
          // 落盘失败时恢复工具，避免 UI 与磁盘分叉
          restoreState(before)
          return {
            ok: false,
            failures: [],
            retained: true,
            error: errorText("saveFailed"),
          }
        }
        return {
          ok: true,
          failures: [],
          retained: false,
        }
      })
    } finally {
      releaseReserved(reserved)
      release(toolId)
    }
  }

  async function deleteShortcut(
    toolId: string,
    shortcutPath: string,
  ): Promise<{ ok: boolean, error?: string }> {
    const tool = findTool(toolId)
    if (!tool) {
      return {
        ok: false,
        error: errorText("toolMissing"),
      }
    }
    if (!acquire(toolId)) {
      return {
        ok: false,
        error: errorText("toolBusy"),
      }
    }
    const targetKey = shortcutPath.toLowerCase()
    let reservedKey: string | null = null
    try {
      const exists = tool.shortcuts.some(
        (record) => record.path.toLowerCase() === targetKey,
      )
      if (!exists) {
        return {
          ok: false,
          error: errorText("shortcutMissing"),
        }
      }
      if (reservedPaths.has(targetKey)) {
        return {
          ok: false,
          error: errorText("operationInProgress"),
        }
      }
      reservedPaths.add(targetKey)
      reservedKey = targetKey

      const result = await deleteShortcutFile(shortcutPath)
      if (!result.ok) return result
      if (disposed) {
        return {
          ok: false,
          error: errorText("operationInProgress"),
        }
      }

      return await runState(async (): Promise<{ ok: boolean, error?: string }> => {
        const live = findTool(toolId)
        if (!live) {
          return {
            ok: false,
            error: errorText("toolMissing"),
          }
        }
        const before = captureState()
        live.shortcuts = live.shortcuts.filter(
          (record) => record.path.toLowerCase() !== targetKey,
        )
        live.updatedAt = Date.now()
        shortcutStatuses.delete(targetKey)
        if (!(await persistState())) {
          restoreState(before)
          return {
            ok: false,
            error: errorText("saveFailed"),
          }
        }
        return { ok: true }
      })
    } finally {
      if (reservedKey) reservedPaths.delete(reservedKey)
      release(toolId)
    }
  }

  async function refreshTool(toolId: string): Promise<void> {
    const tool = findTool(toolId)
    if (!tool) return
    if (!acquire(toolId)) return
    try {
      await diagnoseAndRefreshTool(toolId)
    } finally {
      release(toolId)
    }
  }

  async function scanPrograms(): Promise<ProgramScanOutcome> {
    if (scanning.value) {
      return {
        ok: false,
        kind: "unknown",
        message: errorText("operationInProgress"),
      }
    }
    scanning.value = true
    try {
      const outcome = await shell.scanPrograms()
      if (disposed) {
        return {
          ok: false,
          kind: "unknown",
          message: errorText("operationInProgress"),
        }
      }
      return outcome
    } finally {
      scanning.value = false
    }
  }

  /** 批量加入扫描结果：一次落盘，失败整体回滚；提交时在事务内复核上限与重复 */
  async function addPrograms(candidates: ProgramCandidate[]): Promise<AddProgramsResult> {
    if (addingPrograms.value) {
      return {
        ok: false,
        added: 0,
        duplicates: 0,
        overflow: 0,
        error: errorText("operationInProgress"),
      }
    }
    addingPrograms.value = true
    try {
      const initialPlan = planProgramAdditions(
        tools.value.map((tool) => tool.path),
        candidates,
        MAX_TOOLS,
      )
      if (initialPlan.accepted.length === 0) {
        return {
          ok: true,
          added: 0,
          duplicates: initialPlan.duplicateCount,
          overflow: initialPlan.overflowCount,
        }
      }

      const created: (ElevationTool | null)[] = Array.from(
        { length: initialPlan.accepted.length },
        () => null,
      )
      const pendingDiagnoses = new Map<string, PermissionDiagnosis>()
      await runWithConcurrency(
        initialPlan.accepted.map((candidate, index) => ({
          candidate,
          index,
        })),
        4,
        async ({
          candidate,
          index,
        }) => {
          const diagnosis = await diagnosePath(candidate.path)
          if (disposed) return
          const now = Date.now()
          const tool: ElevationTool = {
            id: createToolId(),
            name: suggestProgramName(candidate, i18n.defaultToolName),
            path: candidate.path,
            args: "",
            workingDir: defaultWorkingDir(candidate.path),
            requireAdmin: diagnosis.recommendedElevate,
            shortcuts: [],
            createdAt: now,
            updatedAt: now,
          }
          created[index] = tool
          pendingDiagnoses.set(tool.id, diagnosis)
        },
      )

      if (disposed) {
        return {
          ok: false,
          added: 0,
          duplicates: initialPlan.duplicateCount,
          overflow: initialPlan.overflowCount,
          error: errorText("operationInProgress"),
        }
      }

      const candidatesCreated = created.filter(
        (tool): tool is ElevationTool => tool !== null,
      )
      if (candidatesCreated.length === 0) {
        return {
          ok: true,
          added: 0,
          duplicates: initialPlan.duplicateCount,
          overflow: initialPlan.overflowCount,
        }
      }

      return await runState(async (): Promise<AddProgramsResult> => {
        const existing = new Set(tools.value.map((tool) => tool.path.toLowerCase()))
        let duplicates = initialPlan.duplicateCount
        let overflow = initialPlan.overflowCount
        const unique = candidatesCreated.filter((tool) => {
          const key = tool.path.toLowerCase()
          if (existing.has(key)) {
            duplicates += 1
            return false
          }
          existing.add(key)
          return true
        })
        const slots = Math.max(0, MAX_TOOLS - tools.value.length)
        const accepted = unique.slice(0, slots)
        overflow += unique.length - accepted.length
        if (accepted.length === 0) {
          return {
            ok: true,
            added: 0,
            duplicates,
            overflow,
          }
        }

        const before = captureState()
        tools.value = [...accepted, ...tools.value]
          .sort((a, b) => b.updatedAt - a.updatedAt)
        for (const tool of accepted) {
          const diagnosis = pendingDiagnoses.get(tool.id)
          if (diagnosis) diagnoses.set(tool.id, diagnosis)
        }
        if (!(await persistState())) {
          restoreState(before)
          return {
            ok: false,
            added: 0,
            duplicates,
            overflow,
            error: errorText("saveFailed"),
          }
        }
        return {
          ok: true,
          added: accepted.length,
          duplicates,
          overflow,
        }
      })
    } finally {
      addingPrograms.value = false
    }
  }

  function makeDraft(tool?: ElevationTool): ToolDraft {
    if (!tool) {
      return {
        name: "",
        path: "",
        args: "",
        workingDir: "",
        requireAdmin: false,
        location: "desktop",
        customDir: "",
      }
    }
    return {
      name: tool.name,
      path: tool.path,
      args: tool.args,
      workingDir: tool.workingDir,
      requireAdmin: tool.requireAdmin,
      location: tool.shortcuts[0]?.location ?? "desktop",
      customDir: tool.shortcuts[0]?.location === "custom"
        ? windowsDirname(tool.shortcuts[0].path)
        : "",
    }
  }

  function dispose(): void {
    if (disposed) return
    disposed = true
    shell.cancelActive()
    reservedPaths.clear()
    busyIds.clear()
    diagnosingCounts.clear()
    diagnosingIds.clear()
  }

  onUnmounted(() => {
    dispose()
  })

  return {
    tools,
    loading,
    refreshing,
    scanning,
    addingPrograms,
    privilege,
    privilegeLoading,
    saveError,
    load,
    refreshPrivilege,
    refreshAll,
    refreshTool,
    diagnosePath,
    diagnoseFor: diagnosisFor,
    shortcutStatusFor,
    isBusy,
    isDiagnosing,
    createTool,
    updateTool,
    createShortcutFor,
    runTool,
    deleteTool,
    deleteShortcut,
    scanPrograms,
    addPrograms,
    makeDraft,
    dispose,
  }
}
