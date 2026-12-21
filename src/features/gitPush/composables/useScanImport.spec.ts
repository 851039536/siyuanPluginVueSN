// useScanImport 多路径弹窗流程单测（假依赖，无 DOM）
import { ref } from "vue"
import { describe, expect, it, vi } from "vitest"
import type { ScannedGitRepo } from "../types/storage"
import { useScanImport } from "./useScanImport"

vi.mock("siyuan", () => ({ showMessage: vi.fn() }))

type ScanRepo = ScannedGitRepo & { alreadyImported: boolean }

function setup(saved: string[] = [], scanned: ScanRepo[] = []) {
  const scanResults = ref<ScanRepo[]>([])
  const activeCategory = ref("")
  const startScan = vi.fn(async (_dirs: string[]) => {
    scanResults.value = scanned
  })
  const importScanResults = vi.fn(async () => ({ imported: 0, skipped: 0 }))
  const loadProjects = vi.fn(async () => {})
  const getScanDirs = vi.fn(async () => saved)
  const setScanDirs = vi.fn(async (_dirs: string[]) => {})
  const state = useScanImport({
    scanResults,
    activeCategory,
    startScan,
    importScanResults,
    loadProjects,
    getScanDirs,
    setScanDirs,
    tf: (key, ...args) => `${key}${args.join(",")}`,
  })
  return { state, scanResults, startScan, importScanResults, loadProjects, getScanDirs, setScanDirs }
}

describe("useScanImport 多扫描目录", () => {
  it("打开弹窗预填多路径；扫描前归一化去重并只持久化有效目录，成功自动全选未导入项", async () => {
    const { state, startScan, setScanDirs } = setup(
      ["  C:\\work\\a  ", "", "c:/work/a/", "D:\\work\\b"],
      [
        { name: "a", path: "C:\\work\\a", alreadyImported: false },
        { name: "b", path: "D:\\work\\b", alreadyImported: true },
      ],
    )

    await state.handleOpenScan()
    expect(state.scanDirs.value).toEqual(["C:\\work\\a", "D:\\work\\b"])

    await state.handleStartScan(["  C:\\work\\a  ", "", "c:/work/a/", "D:\\work\\b", "D:\\work\\b\\"])

    expect(startScan).toHaveBeenCalledWith(["C:\\work\\a", "D:\\work\\b"])
    expect(setScanDirs).toHaveBeenCalledWith(["C:\\work\\a", "D:\\work\\b"])
    expect(state.scanDirs.value).toEqual(["C:\\work\\a", "D:\\work\\b"])
    expect(state.scanSelection.value).toEqual({ "C:\\work\\a": true })
  })

  it("没有有效目录不触发扫描；扫描失败展示错误且不持久化", async () => {
    const { state, startScan, setScanDirs } = setup()
    await state.handleOpenScan()
    expect(state.scanDirs.value).toEqual([""])

    await state.handleStartScan(["", "   "])
    expect(startScan).not.toHaveBeenCalled()
    expect(state.scanError.value).toBe("")

    startScan.mockRejectedValueOnce(new Error("路径不存在：C:\\missing"))
    await state.handleStartScan([" C:\\missing "])
    expect(startScan).toHaveBeenCalledWith(["C:\\missing"])
    expect(state.scanError.value).toBe("路径不存在：C:\\missing")
    expect(setScanDirs).not.toHaveBeenCalled()
  })

  it("读取预填目录失败不应阻塞弹窗打开", async () => {
    const { state, getScanDirs } = setup()
    getScanDirs.mockRejectedValueOnce(new Error("disk read failed"))

    await state.handleOpenScan()

    expect(state.showScanDialog.value).toBe(true)
    expect(state.scanDirs.value).toEqual([""])
  })
})
