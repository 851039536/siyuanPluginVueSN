import type {
  FileChecksum,
  PersistFn,
} from "../types"
/**
 * 备份文件校验值管理 composable
 *
 * 维护 SHA-256 校验值列表状态，提供保存（同名覆盖并移到头部）、删除单条与清空能力。
 * saveChecksum 支持 persistNow=false 批量场景只更新内存，循环结束后由调用方统一落盘。
 * 通过依赖注入的 persist 写入存储槽，不直接接触插件实例。
 */
import { ref } from "vue"
import { MAX_CHECKSUM_COUNT } from "../types"

export function useChecksums(deps: { persist: PersistFn }) {
  const checksums = ref<FileChecksum[]>([])

  /**
   * 保存一条校验值（同名覆盖并移到头部），默认立即落盘。
   * @param fileName 文件名（去重键）
   * @param filePath 文件绝对路径
   * @param fileSize 文件大小（字节）
   * @param checksum SHA-256 十六进制摘要
   * @param persistNow 传 false 时只更新内存不落盘，供批量循环场景使用
   */
  async function saveChecksum(
    fileName: string,
    filePath: string,
    fileSize: number,
    checksum: string,
    persistNow = true,
  ): Promise<void> {
    // 落盘失败时要能回滚到操作前的列表（含同名覆盖与上限截断造成的改动）
    const previous = [...checksums.value]
    const item: FileChecksum = {
      fileName,
      filePath,
      checksum,
      fileSize,
      time: new Date().toISOString(),
    }
    // 同名覆盖：移除旧条目后 unshift 到头部，与新增条目的"最近在前"语义一致
    const idx = checksums.value.findIndex((c) => c.fileName === fileName)
    if (idx >= 0) {
      checksums.value.splice(idx, 1)
    }
    checksums.value.unshift(item)
    // 上限截断：丢弃最旧条目，防止存储单调膨胀
    if (checksums.value.length > MAX_CHECKSUM_COUNT) {
      checksums.value = checksums.value.slice(0, MAX_CHECKSUM_COUNT)
    }
    if (persistNow) {
      try {
        await persistChecksums()
      } catch (err: unknown) {
        checksums.value = previous
        throw err
      }
    }
  }

  /** 将当前内存中的校验值列表写入存储槽；落盘失败向上抛错（批量场景由调用方告警） */
  async function persistChecksums(): Promise<void> {
    await deps.persist((s) => s.checksums.save({ items: checksums.value }))
  }

  /** 清空校验值并落盘：落盘失败时恢复清空前的内存列表并向上抛错 */
  async function clearChecksums(): Promise<void> {
    const previous = [...checksums.value]
    checksums.value = []
    try {
      await persistChecksums()
    } catch (err: unknown) {
      checksums.value = previous
      throw err
    }
  }

  /** 删除单条校验值并落盘：落盘失败时恢复删除前的内存列表并向上抛错 */
  async function removeOneChecksum(fileName: string): Promise<void> {
    const previous = [...checksums.value]
    checksums.value = checksums.value.filter((c) => c.fileName !== fileName)
    try {
      await persistChecksums()
    } catch (err: unknown) {
      checksums.value = previous
      throw err
    }
  }

  return {
    checksums,
    saveChecksum,
    persistChecksums,
    clearChecksums,
    removeOneChecksum,
  }
}
