/**
 * 备份日志 / 校验值严格落盘测试
 *
 * - 落盘失败（persist 抛错，对应 persistS3BackupStorageStrict）时：
 *   addLog 告警不产生 unhandled rejection；clear/remove/save(persistNow=true) 恢复操作前列表并向上抛错
 * - persistNow=false 的批量场景保持只更新内存、不落盘
 * - useBackupRecords 确实注入严格持久化（save 返回 false 会触发上面的恢复/告警）
 */
import { afterEach, describe, expect, it, vi } from "vitest"
import type { S3Backup } from "../index"
import { setS3BackupInstance } from "../instance"
import type {
  FileChecksum,
  PersistFn,
  S3BackupStorage,
} from "../types"
import { useBackupLogs } from "./useBackupLogs"
import { useBackupRecords } from "./useBackupRecords"
import { useChecksums } from "./useChecksums"

function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

const emptyStorage = {
  backupLogs: { save: vi.fn(async () => true) },
  checksums: { save: vi.fn(async () => true) },
} as unknown as S3BackupStorage

/** 可切换成功/失败的 persist 替身；成功时透传 save 以保持与真实调用形态一致 */
function createTogglePersist(): {
  persist: PersistFn
  setFail: (fail: boolean) => void
  calls: number
} {
  let fail = false
  let calls = 0
  return {
    persist: async (save) => {
      calls++
      if (fail) {
        throw new Error("persist failed")
      }
      await save(emptyStorage)
    },
    setFail: (value: boolean) => {
      fail = value
    },
    get calls() {
      return calls
    },
  }
}

function logInput(name = "a.zip") {
  return {
    type: "localZip" as const,
    action: "local",
    fileName: name,
    success: true,
  }
}

const OLD_CHECKSUM: FileChecksum = {
  fileName: "a.zip",
  filePath: "/backup/a.zip",
  checksum: "old-hash",
  fileSize: 10,
  time: "2026-01-01T00:00:00.000Z",
}

afterEach(() => {
  setS3BackupInstance(null)
  vi.restoreAllMocks()
})

describe("useBackupLogs", () => {
  it("addLog 落盘失败：console.warn 告警，日志仍保留且不产生 unhandled rejection", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const p = createTogglePersist()
    p.setFail(true)
    const { backupLogs, addLog } = useBackupLogs({ persist: p.persist })

    addLog(logInput("fail.zip"))
    await flush()

    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0][0])).toContain("日志落盘失败")
    expect(backupLogs.value).toHaveLength(1)
    expect(backupLogs.value[0]).toMatchObject({ fileName: "fail.zip", success: true })
    expect(p.calls).toBe(1)
  })

  it("clearLogs 落盘失败：恢复清空前的内存列表并向上抛错", async () => {
    const p = createTogglePersist()
    const { backupLogs, addLog, clearLogs } = useBackupLogs({ persist: p.persist })
    addLog(logInput("keep-1.zip"))
    await flush()
    addLog(logInput("keep-2.zip"))
    await flush()
    const before = [...backupLogs.value]
    expect(before).toHaveLength(2)

    p.setFail(true)
    await expect(clearLogs()).rejects.toThrow("persist failed")
    expect(backupLogs.value).toEqual(before)

    p.setFail(false)
    await clearLogs()
    expect(backupLogs.value).toEqual([])
  })
})

describe("useChecksums", () => {
  it("persistChecksums 落盘失败向上抛错（不吞错）", async () => {
    const p = createTogglePersist()
    const { checksums, persistChecksums } = useChecksums({ persist: p.persist })
    checksums.value = [{ ...OLD_CHECKSUM }]
    p.setFail(true)

    await expect(persistChecksums()).rejects.toThrow("persist failed")
    // persistChecksums 本身不改列表
    expect(checksums.value).toEqual([OLD_CHECKSUM])
  })

  it("clearChecksums 落盘失败：恢复操作前列表并抛错", async () => {
    const p = createTogglePersist()
    const { checksums, clearChecksums } = useChecksums({ persist: p.persist })
    checksums.value = [{ ...OLD_CHECKSUM }]
    p.setFail(true)

    await expect(clearChecksums()).rejects.toThrow("persist failed")
    expect(checksums.value).toEqual([OLD_CHECKSUM])

    p.setFail(false)
    await clearChecksums()
    expect(checksums.value).toEqual([])
  })

  it("removeOneChecksum 落盘失败：恢复删除前列表并抛错", async () => {
    const p = createTogglePersist()
    const { checksums, removeOneChecksum } = useChecksums({ persist: p.persist })
    checksums.value = [{ ...OLD_CHECKSUM }]
    p.setFail(true)

    await expect(removeOneChecksum("a.zip")).rejects.toThrow("persist failed")
    expect(checksums.value).toEqual([OLD_CHECKSUM])
  })

  it("saveChecksum(persistNow=true) 落盘失败：恢复操作前列表（含同名覆盖前的旧值）并抛错", async () => {
    const p = createTogglePersist()
    const { checksums, saveChecksum } = useChecksums({ persist: p.persist })
    checksums.value = [{ ...OLD_CHECKSUM }]
    p.setFail(true)

    await expect(saveChecksum("a.zip", "/backup/a.zip", 20, "new-hash")).rejects.toThrow("persist failed")
    expect(checksums.value).toEqual([OLD_CHECKSUM])

    p.setFail(false)
    await saveChecksum("a.zip", "/backup/a.zip", 20, "new-hash")
    expect(checksums.value).toHaveLength(1)
    expect(checksums.value[0]).toMatchObject({ fileName: "a.zip", checksum: "new-hash", fileSize: 20 })
  })

  it("saveChecksum(persistNow=false) 只更新内存不落盘，批量统一落盘失败不主动回滚", async () => {
    const p = createTogglePersist()
    const { checksums, saveChecksum, persistChecksums } = useChecksums({ persist: p.persist })

    await saveChecksum("a.zip", "/backup/a.zip", 10, "hash-a", false)
    await saveChecksum("b.zip", "/backup/b.zip", 20, "hash-b", false)
    expect(p.calls).toBe(0)
    expect(checksums.value.map((c) => c.fileName)).toEqual(["b.zip", "a.zip"])

    p.setFail(true)
    await expect(persistChecksums()).rejects.toThrow("persist failed")
    // 批量落盘由调用方既有 catch 告警；此处仅确认失败被传播、内存保留批量结果
    expect(checksums.value.map((c) => c.fileName)).toEqual(["b.zip", "a.zip"])
  })
})

describe("useBackupRecords 注入严格持久化", () => {
  it("save 返回 false 时：addLog 告警；clearLogs / saveChecksum / clearChecksums 抛错并恢复列表", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const storage = {
      backupLogs: {
        save: vi.fn(async () => false),
        load: vi.fn(async () => ({ logs: [] })),
      },
      checksums: {
        save: vi.fn(async () => false),
        load: vi.fn(async () => ({ items: [] })),
      },
    } as unknown as S3BackupStorage
    setS3BackupInstance({ getStorage: () => storage } as unknown as S3Backup)

    const records = useBackupRecords()

    records.addLog(logInput("strict.zip"))
    await flush()
    expect(warn).toHaveBeenCalled()
    expect(String(warn.mock.calls[0][0])).toContain("日志落盘失败")
    expect(records.backupLogs.value).toHaveLength(1)

    const logsBefore = [...records.backupLogs.value]
    await expect(records.clearLogs()).rejects.toThrow("s3 backup storage save failed")
    expect(records.backupLogs.value).toEqual(logsBefore)

    await expect(records.saveChecksum("strict.zip", "/backup/strict.zip", 1, "hash"))
      .rejects.toThrow("s3 backup storage save failed")
    expect(records.checksums.value).toEqual([])

    records.checksums.value = [{ ...OLD_CHECKSUM }]
    await expect(records.removeOneChecksum("a.zip")).rejects.toThrow("s3 backup storage save failed")
    expect(records.checksums.value).toEqual([OLD_CHECKSUM])

    await expect(records.clearChecksums()).rejects.toThrow("s3 backup storage save failed")
    expect(records.checksums.value).toEqual([OLD_CHECKSUM])
  })
})
