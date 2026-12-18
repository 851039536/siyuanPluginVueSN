/**
 * 密码箱会话管理器（实例级生命周期）
 *
 * 职责：
 * - 自动锁定：按安全设置的空闲分钟数，到时清空密钥与内存明文
 * - 自动备份：数据变更后合并上传（去抖 + 最小间隔），登录成功时补偿一次
 * - 卸载清理：定时器、变更回调、会话密钥
 *
 * 由 `registerPasswordVault` 创建并挂到 `(plugin as any).__passwordVault`，
 * 字段名登记在 `src/index.ts` 的 DESTROYABLE_KEYS，由 onunload 统一 destroy。
 */
import type { Plugin } from "siyuan"
import { watch } from "vue"
import { TimerRegistry } from "@/utils/timerRegistry"
import type { TimerHandle } from "@/utils/timerRegistry"
import { createErrorLogGate, summarizeS3ErrorText } from "@/utils/s3/errorText"
import { getErrorMessage } from "@/utils/stringUtils"
import {
  backupSettings,
  initVaultStorage,
  isLoggedIn,
  loadVaultMeta,
  loadVaultSettings,
  lockVault,
  resetVaultSession,
  securitySettings,
  setVaultChangeListener,
} from "../../composables/usePasswordVaultData"
import { performVaultBackup } from "./service"
import {
  AUTO_BACKUP_DEBOUNCE_MS,
  AUTO_BACKUP_MIN_INTERVAL_MS,
} from "./types"

/** 分钟 → 毫秒 */
const MINUTE = 60 * 1000

export class VaultBackupManager {
  private readonly plugin: Plugin
  private readonly timers = new TimerRegistry()
  private idleHandle: TimerHandle | null = null
  private autoHandle: TimerHandle | null = null
  private stopUnlockWatch: (() => void) | null = null
  private running = false
  private pending = false
  private lastAutoRunAt = 0
  private destroyed = false
  /** 自动备份持续失败时同一错误只告警一次，成功后再遇到失败会重新记录 */
  private readonly autoBackupErrorGate = createErrorLogGate()

  constructor(plugin: Plugin) {
    this.plugin = plugin
  }

  /** 启动：初始化存储、读取设置、挂变更监听与解锁监听、布防空闲锁定 */
  async init(): Promise<void> {
    initVaultStorage(this.plugin)
    await Promise.all([loadVaultMeta(), loadVaultSettings()])
    setVaultChangeListener(() => this.requestAutoBackup())
    this.stopUnlockWatch = watch(isLoggedIn, (loggedIn) => {
      // 解锁/锁定都重置空闲计时（解锁后重新计时，锁定时计时器自然失效）
      this.armIdleTimer()
      if (loggedIn) {
        this.requestAutoBackup()
      }
    })
    this.armIdleTimer()
  }

  /**
   * 用户活动：重置空闲锁定计时。
   * 由密码箱弹窗在鼠标/键盘活动时调用（仅弹窗内的活动算数）。
   */
  touch(): void {
    if (this.destroyed) {
      return
    }
    this.armIdleTimer()
  }

  /** 设置变更后重新布防（自动锁定分钟数） */
  applySettings(): void {
    this.armIdleTimer()
  }

  /** 布防空闲锁定：未解锁或不开启自动锁定时不设计时 */
  private armIdleTimer(): void {
    this.timers.clear(this.idleHandle)
    this.idleHandle = null
    const minutes = Number(securitySettings.value.autoLockMinutes) || 0
    if (!isLoggedIn.value || minutes <= 0) {
      return
    }
    this.idleHandle = this.timers.setTimeout(() => {
      this.idleHandle = null
      lockVault()
      console.info("[密码箱] 空闲超时，已自动锁定")
    }, minutes * MINUTE)
  }

  /** 数据变更 / 登录后的自动备份请求（受设置开关约束） */
  requestAutoBackup(): void {
    if (this.destroyed || !backupSettings.value.autoBackupEnabled || !isLoggedIn.value) {
      return
    }
    this.scheduleAuto()
  }

  /** 合并调度：去抖 + 最小间隔；同一时刻只有一个在跑，跑完按需补跑 */
  private scheduleAuto(): void {
    this.timers.clear(this.autoHandle)
    const sinceLast = Date.now() - this.lastAutoRunAt
    const wait = Math.max(
      AUTO_BACKUP_DEBOUNCE_MS,
      AUTO_BACKUP_MIN_INTERVAL_MS - sinceLast,
    )
    this.autoHandle = this.timers.setTimeout(() => {
      this.autoHandle = null
      void this.runAutoBackup()
    }, wait)
  }

  private async runAutoBackup(): Promise<void> {
    if (this.destroyed) {
      return
    }
    if (this.running) {
      this.pending = true
      return
    }
    if (!isLoggedIn.value || !backupSettings.value.autoBackupEnabled) {
      return
    }
    this.running = true
    try {
      await performVaultBackup(this.plugin)
      this.autoBackupErrorGate.reset()
    } catch (err) {
      // 无人值守：只记控制台；错误同时已写入 backupState.lastError 供面板展示
      const detail = summarizeS3ErrorText(getErrorMessage(err)) || "unknown"
      if (this.autoBackupErrorGate.shouldLog(detail)) {
        console.warn("[密码箱] 自动备份失败:", detail)
      }
    } finally {
      this.running = false
      this.lastAutoRunAt = Date.now()
      if (this.pending) {
        this.pending = false
        this.scheduleAuto()
      }
    }
  }

  destroy(): void {
    this.destroyed = true
    setVaultChangeListener(null)
    this.stopUnlockWatch?.()
    this.stopUnlockWatch = null
    this.timers.clearAll()
    // 释放存储单例与会话密钥（插件重载后不复用旧 Plugin 引用）
    resetVaultSession()
  }
}

// ============================================================
// 模块级单例（供 Vue 组件取用；生命周期仍由 register/destroy 管理）
// ============================================================

let managerInstance: VaultBackupManager | null = null

/** 获取当前管理器（未启用密码箱时为 null） */
export function getVaultBackupManager(): VaultBackupManager | null {
  return managerInstance
}

/** 设置当前管理器（仅 register / destroy 调用） */
export function setVaultBackupManager(instance: VaultBackupManager | null): void {
  managerInstance = instance
}
