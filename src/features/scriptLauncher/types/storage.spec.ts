// 脚本启动器元数据串行写与严格写盘单测
//
// 背景：add/update/remove/updateLastRun/importFileContent 原实现各自「读元数据 → 文件操作
// → 改元数据 → 写回」且未串行，并发时会丢更新；元数据写入还用 save() 的 boolean 返回值，
// 失败仍对外表现为成功。本文件用内存假 Plugin + mock @/api 的文件系统验证：
//   - 并发新增/更新不再丢元数据；
//   - 同名并发新增只成功一个；
//   - saveData 失败时所有写操作 reject，不再报告成功。
import type { Plugin } from "siyuan"
import type {
  CreateScriptDTO,
  Script,
} from "./index"
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest"

const { files, putFile, getFile, removeFile, getWorkspaceDir } = vi.hoisted(() => {
  const files = new Map<string, string>()
  const wait = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 2))

  const putFile = vi.fn(async (path: string, _isDir: boolean, file: Blob) => {
    await wait()
    files.set(path, await file.text())
    return null
  })

  const getFile = vi.fn(async (path: string) => {
    await wait()
    const content = files.get(path)
    return content === undefined ? null : new Blob([content], { type: "text/plain" })
  })

  const removeFile = vi.fn(async (path: string) => {
    await wait()
    files.delete(path)
    return null
  })

  const getWorkspaceDir = vi.fn(async () => "C:/workspace")

  return {
    files,
    putFile,
    getFile,
    removeFile,
    getWorkspaceDir,
  }
})

vi.mock("@/api", () => ({ putFile, getFile, removeFile, getWorkspaceDir }))

import { ScriptStorage } from "./storage"

const SCRIPTS_KEY = "scriptLauncher-scripts"
const SC_DIR = "data/storage/sc"

class MemoryPlugin {
  data = new Map<string, unknown>()
  failLoad = false
  failSave = false
  saveCalls = 0

  async loadData(key: string): Promise<unknown> {
    // 让出事件循环，放大并发读-改-写的重叠窗口
    await new Promise((resolve) => setTimeout(resolve, 2))
    if (this.failLoad) throw new Error("load failed")
    const value = this.data.get(key)
    return value === undefined ? "" : structuredClone(value)
  }

  async saveData(key: string, value: unknown): Promise<void> {
    this.saveCalls++
    await new Promise((resolve) => setTimeout(resolve, 2))
    if (this.failSave) throw new Error("save failed")
    this.data.set(key, structuredClone(value))
  }
}

function createStorage(plugin: MemoryPlugin): ScriptStorage {
  return new ScriptStorage(plugin as unknown as Plugin)
}

function createDTO(name: string, overrides: Partial<CreateScriptDTO> = {}): CreateScriptDTO {
  return {
    name,
    language: "python",
    category: "默认",
    description: "",
    content: `print("${name}")`,
    ...overrides,
  }
}

function storedScripts(plugin: MemoryPlugin): Script[] {
  return (plugin.data.get(SCRIPTS_KEY) as Script[] | undefined) ?? []
}

describe("ScriptStorage 串行写与严格写盘", () => {
  let plugin: MemoryPlugin
  let storage: ScriptStorage

  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    vi.spyOn(console, "warn").mockImplementation(() => {})
    files.clear()
    putFile.mockClear()
    getFile.mockClear()
    removeFile.mockClear()
    getWorkspaceDir.mockClear()
    plugin = new MemoryPlugin()
    storage = createStorage(plugin)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("并发新增两个不同名脚本：元数据两条都在，文件写入次数与内容不丢", async () => {
    const [a, b] = await Promise.all([
      storage.add(createDTO("alpha", {
        language: "python",
        content: "print(1)",
      })),
      storage.add(createDTO("beta", {
        language: "bash",
        content: "echo 2",
      })),
    ])

    const all = await storage.getAll()
    expect(all.map((s) => s.name).sort()).toEqual(["alpha", "beta"])
    expect(all.find((s) => s.id === a.id)?.fileName).toBe("alpha.py")
    expect(all.find((s) => s.id === b.id)?.fileName).toBe("beta.sh")
    expect(putFile).toHaveBeenCalledTimes(2)
    expect(files.get(`${SC_DIR}/alpha.py`)).toBe("print(1)")
    expect(files.get(`${SC_DIR}/beta.sh`)).toBe("echo 2")
  })

  it("并发新增同名脚本：只成功一个，另一个 reject，且不重复写文件", async () => {
    const results = await Promise.allSettled([
      storage.add(createDTO("same", { content: "first" })),
      storage.add(createDTO("same", { content: "second" })),
    ])

    const fulfilled = results.filter((r): r is PromiseFulfilledResult<Script> => r.status === "fulfilled")
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === "rejected")
    expect(fulfilled).toHaveLength(1)
    expect(rejected).toHaveLength(1)
    expect((rejected[0].reason as Error).message).toBe("Script name already exists")

    expect(storedScripts(plugin)).toHaveLength(1)
    // 队列按提交顺序执行：先入队者胜出
    expect(files.get(`${SC_DIR}/same.py`)).toBe("first")
    expect(putFile).toHaveBeenCalledTimes(1)
  })

  it("非法文件名与重名校验基于队列内读取的最新清单，isNameUnique 对外仍可用", async () => {
    await expect(storage.add(createDTO("bad/name"))).rejects.toThrow("illegal characters")
    expect(putFile).not.toHaveBeenCalled()

    const added = await storage.add(createDTO("ok"))
    await expect(storage.add(createDTO("ok"))).rejects.toThrow("Script name already exists")
    expect(putFile).toHaveBeenCalledTimes(1)

    expect(await storage.isNameUnique("ok")).toBe(false)
    expect(await storage.isNameUnique("ok", added.id)).toBe(true)
    expect(await storage.isNameUnique("other")).toBe(true)
  })

  it("并发更新两个不同脚本：两处修改都保留", async () => {
    const a = await storage.add(createDTO("a"))
    const b = await storage.add(createDTO("b"))

    await Promise.all([
      storage.update(a.id, { category: "AI" }),
      storage.update(b.id, { description: "b 的描述" }),
    ])

    const all = await storage.getAll()
    expect(all.find((s) => s.id === a.id)?.category).toBe("AI")
    expect(all.find((s) => s.id === a.id)?.description).toBe("")
    expect(all.find((s) => s.id === b.id)?.description).toBe("b 的描述")
    expect(all.find((s) => s.id === b.id)?.category).toBe("默认")
  })

  it("update 改名/改语言时保留文件内容：先写新文件再删旧文件", async () => {
    const script = await storage.add(createDTO("old", {
      language: "python",
      content: "print('old')",
    }))

    expect(await storage.update(script.id, {
      name: "new",
      language: "bash",
    })).toBe(true)

    const updated = (await storage.getAll()).find((s) => s.id === script.id)
    expect(updated?.name).toBe("new")
    expect(updated?.language).toBe("bash")
    expect(updated?.fileName).toBe("new.sh")
    expect(files.has(`${SC_DIR}/old.py`)).toBe(false)
    expect(files.get(`${SC_DIR}/new.sh`)).toBe("print('old')")
  })

  it("update 显式传入 content 时写回文件并保留元数据", async () => {
    const script = await storage.add(createDTO("edit", { content: "old" }))

    expect(await storage.update(script.id, { content: "new content" })).toBe(true)

    expect(files.get(`${SC_DIR}/edit.py`)).toBe("new content")
    expect((await storage.getAll()).find((s) => s.id === script.id)?.fileName).toBe("edit.py")
  })

  it("改名 update 元数据落盘失败时保留旧文件与旧元数据", async () => {
    const script = await storage.add(createDTO("old", { content: "keep body" }))
    plugin.failSave = true

    await expect(storage.update(script.id, { name: "new" })).rejects.toThrow("Failed to save scripts")

    const stored = storedScripts(plugin)
    expect(stored).toHaveLength(1)
    expect(stored[0].name).toBe("old")
    expect(stored[0].fileName).toBe("old.py")
    expect(files.get(`${SC_DIR}/old.py`)).toBe("keep body")
  })

  it("remove 元数据落盘失败时不删除脚本文件", async () => {
    const script = await storage.add(createDTO("keep", { content: "keep body" }))
    plugin.failSave = true

    await expect(storage.remove(script.id)).rejects.toThrow("Failed to save scripts")

    expect(storedScripts(plugin)).toHaveLength(1)
    expect(files.get(`${SC_DIR}/keep.py`)).toBe("keep body")
  })

  it("saveData 失败时 add/update/updateLastRun/importFileContent/remove 均 reject 且元数据不变", async () => {
    const a = await storage.add(createDTO("alpha"))
    const before = structuredClone(storedScripts(plugin))
    plugin.failSave = true

    await expect(storage.add(createDTO("beta"))).rejects.toThrow("Failed to save scripts")
    await expect(storage.update(a.id, { description: "changed" })).rejects.toThrow("Failed to save scripts")
    await expect(storage.updateLastRun(a.id)).rejects.toThrow("Failed to save scripts")
    await expect(storage.importFileContent("imported.py", "print(3)")).rejects.toThrow("Failed to save scripts")
    await expect(storage.remove(a.id)).rejects.toThrow("Failed to save scripts")

    // 元数据未半成功写入：新增/更新/导入/删除都不留痕
    expect(storedScripts(plugin)).toEqual(before)
    expect(storedScripts(plugin)).toHaveLength(1)
    expect(storedScripts(plugin)[0].description).toBe("")
    expect(storedScripts(plugin)[0].lastRunAt).toBeUndefined()

    // 队列未被失败任务毒化：恢复写盘后可继续操作
    plugin.failSave = false
    await expect(storage.update(a.id, { category: "恢复" })).resolves.toBe(true)
    expect(storedScripts(plugin)[0].category).toBe("恢复")
  })

  it("updateLastRun 与 update 并发：时间戳与字段修改都保留", async () => {
    const a = await storage.add(createDTO("alpha"))
    const b = await storage.add(createDTO("beta"))

    await Promise.all([
      storage.updateLastRun(a.id),
      storage.update(b.id, { description: "b changed" }),
    ])

    const all = await storage.getAll()
    expect(all.find((s) => s.id === a.id)?.lastRunAt).toEqual(expect.any(Number))
    expect(all.find((s) => s.id === a.id)?.description).toBe("")
    expect(all.find((s) => s.id === b.id)?.description).toBe("b changed")
  })

  it("并发导入两个不同文件：两条元数据与两个文件都落盘", async () => {
    const [one, two] = await Promise.all([
      storage.importFileContent("one.py", "print(1)"),
      storage.importFileContent("two.sh", "echo 2"),
    ])

    const all = await storage.getAll()
    expect(all.map((s) => s.fileName).sort()).toEqual(["one.py", "two.sh"])
    expect(all.find((s) => s.id === one.id)?.language).toBe("python")
    expect(all.find((s) => s.id === two.id)?.language).toBe("bash")
    expect(files.get(`${SC_DIR}/one.py`)).toBe("print(1)")
    expect(files.get(`${SC_DIR}/two.sh`)).toBe("echo 2")
  })

  it("并发重复导入同一文件：只保留一条元数据，后一次内容覆盖前一次", async () => {
    await Promise.all([
      storage.importFileContent("dup.py", "print(1)"),
      storage.importFileContent("dup.py", "print(2)"),
    ])

    const all = await storage.getAll()
    expect(all).toHaveLength(1)
    expect(all[0].fileName).toBe("dup.py")
    expect(files.get(`${SC_DIR}/dup.py`)).toBe("print(2)")
  })

  it("元数据读取失败时写操作抛错且不覆盖既有数据", async () => {
    await storage.add(createDTO("keep"))
    plugin.failLoad = true

    await expect(storage.add(createDTO("new"))).rejects.toThrow("load failed")
    await expect(storage.updateLastRun(storedScripts(plugin)[0].id)).rejects.toThrow("load failed")
    expect(putFile).toHaveBeenCalledTimes(1)

    plugin.failLoad = false
    const all = await storage.getAll()
    expect(all.map((s) => s.name)).toEqual(["keep"])
  })
})
