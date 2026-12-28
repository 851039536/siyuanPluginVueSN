/**
 * instance.ts 持久化辅助测试
 *
 * persistS3BackupStorage 保持宽松语义（实例缺失静默跳过、不判定 save 返回值），
 * 供备份历史 / 上传来源映射等既有流程使用；
 * persistS3BackupStorageStrict 用于日志/校验值：实例缺失或 save 返回 false 时必须抛错。
 */
import { afterEach, describe, expect, it, vi } from "vitest"
import type { S3Backup } from "./index"
import type { S3BackupStorage } from "./types"
import {
  getS3BackupInstance,
  persistS3BackupStorage,
  persistS3BackupStorageStrict,
  setS3BackupInstance,
} from "./instance"

const fakeStorage = {} as S3BackupStorage

function installInstance(): void {
  const fakeInstance = {
    getStorage: () => fakeStorage,
  } as unknown as S3Backup
  setS3BackupInstance(fakeInstance)
}

afterEach(() => {
  setS3BackupInstance(null)
})

describe("persistS3BackupStorage（宽松语义保持）", () => {
  it("实例不存在：静默完成，不调用 save", async () => {
    expect(getS3BackupInstance()).toBeNull()
    const save = vi.fn(async () => true)
    await expect(persistS3BackupStorage(save)).resolves.toBeUndefined()
    expect(save).not.toHaveBeenCalled()
  })

  it("save 返回 false 也视为完成（不抛错）", async () => {
    installInstance()
    const save = vi.fn(async () => false)
    await expect(persistS3BackupStorage(save)).resolves.toBeUndefined()
    expect(save).toHaveBeenCalledWith(fakeStorage)
  })

  it("save 抛错时原样传播（不额外改写错误）", async () => {
    installInstance()
    const boom = new Error("disk full")
    await expect(persistS3BackupStorage(async () => {
      throw boom
    })).rejects.toBe(boom)
  })
})

describe("persistS3BackupStorageStrict（严格语义）", () => {
  it("实例不存在：抛错且不调用 save", async () => {
    expect(getS3BackupInstance()).toBeNull()
    const save = vi.fn(async () => true)
    await expect(persistS3BackupStorageStrict(save)).rejects.toThrow("s3 backup instance not initialized")
    expect(save).not.toHaveBeenCalled()
  })

  it("save 返回 false：抛错", async () => {
    installInstance()
    const save = vi.fn(async () => false)
    await expect(persistS3BackupStorageStrict(save)).rejects.toThrow("s3 backup storage save failed")
    expect(save).toHaveBeenCalledWith(fakeStorage)
  })

  it("save 返回 true：正常完成", async () => {
    installInstance()
    const save = vi.fn(async () => true)
    await expect(persistS3BackupStorageStrict(save)).resolves.toBeUndefined()
    expect(save).toHaveBeenCalledWith(fakeStorage)
  })

  it("save 返回 undefined（非 false）：正常完成", async () => {
    installInstance()
    const save = vi.fn(async () => undefined)
    await expect(persistS3BackupStorageStrict(save)).resolves.toBeUndefined()
  })

  it("save 自身抛错：原样传播", async () => {
    installInstance()
    const boom = new Error("disk full")
    await expect(persistS3BackupStorageStrict(async () => {
      throw boom
    })).rejects.toBe(boom)
  })
})
