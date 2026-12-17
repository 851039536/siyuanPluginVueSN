import type {
  ElevationTool,
  PermissionDiagnosis,
  ToolDraft,
} from "../types"
import type { ElevationAssistantStorageLike } from "./useElevationAssistant"
import {
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  afterAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest"

const mocks = vi.hoisted(() => ({
  inspectShortcut: vi.fn(),
  deleteShortcutFile: vi.fn(),
  diagnoseExecutable: vi.fn(),
}))

vi.mock("../managers/shortcutFiles", () => ({
  inspectShortcut: mocks.inspectShortcut,
  deleteShortcutFile: mocks.deleteShortcutFile,
}))

vi.mock("../managers/diagnostics", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../managers/diagnostics")>()
  return {
    ...actual,
    diagnoseExecutable: mocks.diagnoseExecutable,
  }
})

import { useElevationAssistant } from "./useElevationAssistant"

const workDir = mkdtempSync(join(tmpdir(), "dsh-elevation-ops-"))
const targetExe = join(workDir, "tool.exe")
writeFileSync(targetExe, "MZ-fake")
writeFileSync(join(workDir, "old.lnk"), "MZ-fake-lnk")
writeFileSync(join(workDir, "new.lnk"), "MZ-fake-lnk")
writeFileSync(join(workDir, "b.lnk"), "MZ-fake-lnk")

afterAll(() => {
  rmSync(workDir, {
    recursive: true,
    force: true,
  })
})

function cloneTools(tools: readonly ElevationTool[]): ElevationTool[] {
  return tools.map((tool) => ({
    ...tool,
    shortcuts: tool.shortcuts.map((record) => ({ ...record })),
  }))
}

function makeDiagnosis(path: string): PermissionDiagnosis {
  return {
    targetPath: path,
    checkedAt: Date.now(),
    exists: true,
    kind: "exe",
    arch: "x64",
    size: 1,
    manifestSource: "none",
    manifestLevel: "asInvoker",
    uiAccess: false,
    requiresAdmin: false,
    recommendedElevate: false,
    recommendation: "notRequired",
    reasonCode: "manifestMissing",
  }
}

function makeTool(
  id: string,
  name: string,
  shortcuts: ElevationTool["shortcuts"] = [],
): ElevationTool {
  return {
    id,
    name,
    path: targetExe,
    args: "",
    workingDir: workDir,
    requireAdmin: true,
    shortcuts,
    createdAt: 1,
    updatedAt: 1,
  }
}

function makeStorage(initial: ElevationTool[]) {
  let saveResult: ((tools: readonly ElevationTool[]) => boolean) | boolean = true
  const saveCalls: ElevationTool[][] = []
  const storage: ElevationAssistantStorageLike = {
    loadTools: async () => cloneTools(initial),
    saveTools: async (tools) => {
      saveCalls.push(cloneTools(tools))
      return typeof saveResult === "function" ? saveResult(tools) : saveResult
    },
  }
  return {
    storage,
    saveCalls,
    setSaveResult(value: ((tools: readonly ElevationTool[]) => boolean) | boolean) {
      saveResult = value
    },
  }
}

function makeShell() {
  return {
    getPrivilegeStatus: vi.fn(async () => ({
      ok: true as const,
      status: {
        isAdmin: false,
        integrity: "medium" as const,
        integritySid: "S-1-16-8192",
        user: "tester",
        uacEnabled: true,
        checkedAt: 1,
      },
    })),
    createShortcut: vi.fn(),
    runAsAdmin: vi.fn(async () => ({
      ok: true as const,
    })),
    scanPrograms: vi.fn(async () => ({
      ok: true as const,
      programs: [],
      truncated: false,
      warnings: [],
    })),
    cancelActive: vi.fn(),
    dispose: vi.fn(),
  }
}

function createApi(
  storage: ElevationAssistantStorageLike,
  shell: ReturnType<typeof makeShell>,
) {
  const api = useElevationAssistant({
    plugin: {} as never,
    shell: shell as never,
    i18n: {
      toolBusy: "busy",
      operationInProgress: "in progress",
      toolMissing: "missing",
      saveFailed: "save failed",
      overwriteTitle: "overwrite",
      overwriteMessage: "overwrite?",
    },
    storage,
  })
  return api
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return {
    promise,
    resolve,
  }
}

async function flush(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0))
}

beforeEach(() => {
  vi.restoreAllMocks()
  vi.spyOn(console, "warn").mockImplementation(() => undefined)
  mocks.inspectShortcut.mockReset().mockResolvedValue({
    state: "unknown",
    valid: false,
    runAsAdmin: false,
  })
  mocks.deleteShortcutFile.mockReset().mockResolvedValue({ ok: true })
  mocks.diagnoseExecutable.mockReset().mockImplementation(async (path: string) => makeDiagnosis(path))
})

describe("useElevationAssistant 状态一致性", () => {
  it("删除部分失败且写盘失败时恢复内存记录；重试成功只移除已删除项", async () => {
    const a = join(workDir, "a.lnk")
    const b = join(workDir, "b.lnk")
    const tool = makeTool("t1", "tool", [
      { path: a, location: "custom", runAsAdmin: true, createdAt: 1 },
      { path: b, location: "custom", runAsAdmin: true, createdAt: 2 },
    ])
    const { storage, setSaveResult } = makeStorage([tool])
    const shell = makeShell()
    const api = createApi(storage, shell)
    await api.load()

    mocks.deleteShortcutFile.mockImplementation(async (path: string) => (
      path.toLowerCase() === b.toLowerCase()
        ? { ok: false, error: "trash failed" }
        : { ok: true }
    ))
    setSaveResult(false)
    const failed = await api.deleteTool("t1")
    expect(failed.ok).toBe(false)
    expect(failed.retained).toBe(true)
    expect(failed.failures.map((item) => item.path)).toEqual([b])
    expect(api.tools.value[0].shortcuts.map((item) => item.path)).toEqual([a, b])

    setSaveResult(true)
    const partial = await api.deleteTool("t1")
    expect(partial.ok).toBe(false)
    expect(partial.retained).toBe(true)
    expect(api.tools.value).toHaveLength(1)
    expect(api.tools.value[0].shortcuts.map((item) => item.path)).toEqual([b])
    api.dispose()
  })

  it("refreshAll / refreshTool 持有工具锁，删除忙碌工具被拒绝", async () => {
    const tool = makeTool("t1", "tool", [
      { path: join(workDir, "old.lnk"), location: "custom", runAsAdmin: true, createdAt: 1 },
    ])
    const { storage } = makeStorage([tool])
    const shell = makeShell()
    const api = createApi(storage, shell)
    await api.load()

    const pending = deferred<PermissionDiagnosis>()
    mocks.diagnoseExecutable.mockImplementationOnce(() => pending.promise)
    const refreshPromise = api.refreshAll()
    await flush()
    expect(api.isBusy("t1")).toBe(true)
    const busyDelete = await api.deleteTool("t1")
    expect(busyDelete.retained).toBe(true)
    expect(busyDelete.error).toBeTruthy()
    mocks.diagnoseExecutable.mockClear()
    pending.resolve(makeDiagnosis(tool.path))
    await refreshPromise
    expect(api.isBusy("t1")).toBe(false)
    expect(api.diagnoseFor("t1")?.targetPath).toBe(tool.path)

    const pending2 = deferred<PermissionDiagnosis>()
    mocks.diagnoseExecutable.mockImplementationOnce(() => pending2.promise)
    const refreshToolPromise = api.refreshTool("t1")
    expect(api.isBusy("t1")).toBe(true)
    const busyDelete2 = await api.deleteTool("t1")
    expect(busyDelete2.retained).toBe(true)
    pending2.resolve(makeDiagnosis(tool.path))
    await refreshToolPromise
    expect(api.isBusy("t1")).toBe(false)
    api.dispose()
  })

  it("refreshTool 在卸载后迟到的结果不写入诊断", async () => {
    const tool = makeTool("t1", "tool")
    const { storage } = makeStorage([tool])
    const shell = makeShell()
    const api = createApi(storage, shell)
    await api.load()
    const before = api.diagnoseFor("t1")
    const pending = deferred<PermissionDiagnosis>()
    mocks.diagnoseExecutable.mockImplementationOnce(() => pending.promise)
    const promise = api.refreshTool("t1")
    api.dispose()
    pending.resolve({
      ...makeDiagnosis(tool.path),
      recommendedElevate: true,
      recommendation: "recommended",
    })
    await promise
    expect(api.diagnoseFor("t1")).toBe(before)
  })

  it("更新工具重建快捷方式：冲突需确认，确认后覆盖并迁移记录；写盘失败回滚记录", async () => {
    const oldPath = join(workDir, "old.lnk")
    const newPath = join(workDir, "new.lnk")
    const tool = makeTool("t1", "old", [
      { path: oldPath, location: "custom", runAsAdmin: true, createdAt: 1 },
    ])
    const { storage, setSaveResult } = makeStorage([tool])
    const shell = makeShell()
    shell.createShortcut.mockResolvedValue({
      ok: true,
      path: newPath,
      runAsAdmin: true,
    })
    const api = createApi(storage, shell)
    await api.load()
    const draft: ToolDraft = {
      name: "new",
      path: targetExe,
      args: "",
      workingDir: workDir,
      requireAdmin: true,
      location: "custom",
      customDir: workDir,
    }

    const conflict = await api.updateTool("t1", draft, true)
    expect(conflict.ok).toBe(false)
    expect(conflict.code).toBe("conflict")
    expect(conflict.conflicts).toEqual([newPath])
    expect(shell.createShortcut).not.toHaveBeenCalled()
    expect(api.tools.value[0].name).toBe("old")

    let saves = 0
    setSaveResult(() => {
      saves += 1
      return saves !== 2
    })
    const failedCommit = await api.updateTool("t1", draft, true, { overwrite: true })
    expect(failedCommit.ok).toBe(false)
    expect(failedCommit.code).toBe("saveFailed")
    expect(shell.createShortcut).toHaveBeenCalledTimes(1)
    expect(api.tools.value[0].name).toBe("new")
    expect(api.tools.value[0].shortcuts[0].path).toBe(oldPath)
    expect(mocks.deleteShortcutFile).not.toHaveBeenCalled()

    setSaveResult(true)
    shell.createShortcut.mockClear()
    const ok = await api.updateTool("t1", draft, true, { overwrite: true })
    expect(ok.ok).toBe(true)
    expect(shell.createShortcut).toHaveBeenCalledWith(expect.objectContaining({
      fileName: "new",
      customDir: workDir,
      overwrite: true,
    }))
    expect(api.tools.value[0].shortcuts[0].path).toBe(newPath)
    expect(mocks.deleteShortcutFile).toHaveBeenCalledWith(oldPath)
    api.dispose()
  })

  it("新建快捷方式覆盖其他工具记录时迁移归属", async () => {
    const path = join(workDir, "b.lnk")
    const owner = makeTool("t1", "a", [
      { path, location: "custom", runAsAdmin: true, createdAt: 1 },
    ])
    const other = makeTool("t2", "b")
    const { storage } = makeStorage([owner, other])
    const shell = makeShell()
    shell.createShortcut.mockResolvedValue({
      ok: true,
      path,
      runAsAdmin: true,
    })
    const api = createApi(storage, shell)
    await api.load()
    const outcome = await api.createShortcutFor("t2", {
      location: "custom",
      customDir: workDir,
      overwrite: true,
    })
    expect(outcome.ok).toBe(true)
    const t1 = api.tools.value.find((item) => item.id === "t1")
    const t2 = api.tools.value.find((item) => item.id === "t2")
    expect(t1?.shortcuts).toEqual([])
    expect(t2?.shortcuts.map((item) => item.path)).toEqual([path])
    api.dispose()
  })
})
