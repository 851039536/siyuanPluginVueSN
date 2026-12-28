import type {
  BackupFrequency,
  BackupSettings,
  NativeSyncCheckMode,
  NativeSyncCheckResult,
  NativeSyncCheckStatus,
  SyncRealtimeEvent,
} from "./types"
import type { TimerHandle } from "@/utils/timerRegistry"
/**
 * S3 备份功能模块
 *
 * 提供统一的备份功能：本地 ZIP 压缩备份 + S3 兼容存储上传。
 * 支持手动备份、自动备份定时器、备份列表管理（本地 + 云端）。
 * S3Backup 类管理 persistent Modal、自动备份调度与备份时间戳（运行时唯一事实源）；
 * 模块级单例引用由 instance.ts 持有（避免与面板组件循环依赖）。
 */
import type { ModalAppInstance } from "@/utils/vueAppHelper"
import { Plugin } from "siyuan"
import { injectStyle, removeStyle } from "@/utils/domUtils"
import { CUSTOM_EVENTS, emitCustomEvent } from "@/utils/eventBus"
import { formatTime } from "@/utils/format"
import { getIconHTML } from "@/utils/iconHelper"
import {

  TimerRegistry,
} from "@/utils/timerRegistry"
import { createModalVueApp } from "@/utils/vueAppHelper"
import { getS3ConnectionStore } from "@/utils/s3/connectionStore"
import S3BackupPanel from "./index.vue"
import {
  getS3BackupInstance,
  setS3BackupInstance,
} from "./instance"
import { attachSyncRealtimeListener } from "./modules/syncEvents"
import {
  AUTO_BACKUP_TRIGGER_EVENT,
  DEFAULT_BACKUP_SETTINGS,
  S3BackupStorage,
  SYNC_PROVIDER_S3,
} from "./types"
import { nativeSyncStatusIconName, nativeSyncStatusLabelKey } from "./utils"

/** 自动备份定时器的检查间隔（每分钟 tick 一次） */
const AUTO_BACKUP_TICK_MS = 60 * 1000

/** 思源同步状态栏条目的样式 ID（注入一次，卸载时移除） */
const NATIVE_SYNC_STATUS_STYLE_ID = "s3-backup-native-sync-status-style"

/** 同步事件订阅的探测间隔：思源重连会替换底层 WebSocket，需要重新挂监听 */
const NATIVE_SYNC_REALTIME_PROBE_MS = 10 * 1000

/** 状态栏条目根类名（CSS 与查询共用，避免字符串散落） */
const NATIVE_SYNC_STATUS_CLASS = "s3-native-sync-status"

/** 状态栏条目静态结构：只有一枚图标（不含文字，文字全部走 tooltip / aria-label） */
const NATIVE_SYNC_STATUS_HTML = `<span class="${NATIVE_SYNC_STATUS_CLASS}__icon"></span>`

/**
 * 状态栏条目样式：图标按结论上色（形状区分类别、颜色区分类别内状态）。
 * 用注入而非 SCSS 文件 —— 该节点挂在思源状态栏（不在 Vue 组件树内，scoped 样式覆盖不到）。
 */
const NATIVE_SYNC_STATUS_CSS = `
.${NATIVE_SYNC_STATUS_CLASS} {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 100%;
  min-height: 24px;
  min-width: 28px;
  padding: 0 4px;
  color: var(--b3-theme-on-surface-light);
  cursor: pointer;
  user-select: none;
}
.${NATIVE_SYNC_STATUS_CLASS}:hover {
  background: var(--b3-theme-surface-lighter);
}
.${NATIVE_SYNC_STATUS_CLASS}__icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.${NATIVE_SYNC_STATUS_CLASS}__icon svg {
  display: block;
}
.${NATIVE_SYNC_STATUS_CLASS}[data-native-sync-status="cloudUpToDate"] {
  color: var(--b3-theme-success);
}
.${NATIVE_SYNC_STATUS_CLASS}[data-native-sync-status="workspaceNewer"],
.${NATIVE_SYNC_STATUS_CLASS}[data-native-sync-status="failed"],
.${NATIVE_SYNC_STATUS_CLASS}[data-native-sync-status="syncFailed"] {
  color: var(--b3-theme-error);
}
.${NATIVE_SYNC_STATUS_CLASS}[data-native-sync-status="syncing"] {
  color: var(--b3-theme-primary);
}
.${NATIVE_SYNC_STATUS_CLASS}[data-native-sync-status="noCloudSnapshot"],
.${NATIVE_SYNC_STATUS_CLASS}[data-native-sync-status="emptyWorkspace"] {
  color: var(--b3-card-warning-color, #d97706);
}
`

export class S3Backup {
  private plugin: Plugin
  private storage: S3BackupStorage
  private modal: ModalAppInstance
  private _openHandler: (() => void) | null = null
  private readonly timers = new TimerRegistry()
  private autoBackupTimer: TimerHandle | null = null
  /** 上次备份时间戳（运行时唯一事实源；持久化值经 initAutoBackup 回填，完成后经 updateLastBackupTime 更新） */
  private lastBackupTimestamp = 0
  /** 防重执行状态（实例字段，重启定时器时不会被闭包重置丢失） */
  private lastExecutedHour = -1
  private lastExecutedDateStr = ""
  /** 浮框「检查同步」排队标记：面板未挂载时先记录，挂载后消费 */
  private nativeSyncCheckPending = false
  /** 面板注册的检查执行器（面板常驻，关闭仅隐藏） */
  private nativeSyncCheckHandler: ((mode: NativeSyncCheckMode) => void) | null = null
  /** 思源同步 S3 状态栏条目（null = 未在状态栏显示） */
  private nativeSyncStatusElement: HTMLElement | null = null
  /** 状态栏自动刷新定时器（null = 未启用/未到档位） */
  private nativeSyncStatusTimer: TimerHandle | null = null
  /** 最近一次检查结论：存实例而非面板，状态栏在面板重挂载后仍能立即重绘 */
  private nativeSyncStatusResult: NativeSyncCheckResult | null = null
  /** 最近一次结论的产生时刻（状态栏 tooltip 用） */
  private nativeSyncStatusCheckedAt = 0
  /** 实时事件覆盖的状态（同步中 / 同步失败 / 待同步）；null = 展示最近一次检查结论 */
  private nativeSyncRealtimeStatus: NativeSyncCheckStatus | null = null
  /** 同步事件订阅的取消函数（null = 当前思源版本没有事件广播） */
  private nativeSyncDetachRealtime: (() => void) | null = null
  /** 当前已挂监听的底层 WebSocket（重连后会变，用于识别并重新订阅） */
  private nativeSyncRealtimeSocket: unknown = null
  /** 事件缺失的提示只打一次，避免每 10 秒刷屏 */
  private nativeSyncRealtimeWarned = false
  /** 设置保存串行链：面板多个 @update 连发时防止 load-merge-save 交错覆盖 */
  private saveChain: Promise<void> = Promise.resolve()
  /** 插件卸载标记：初始化跨 await，期间被销毁后不得再启动定时器或打开面板 */
  private destroyed = false

  constructor(plugin: Plugin) {
    this.plugin = plugin
    this.storage = new S3BackupStorage(plugin)

    this.modal = createModalVueApp(S3BackupPanel, {
      maskId: "s3-backup-mask",
      width: "720px",
      height: "80vh",
      persistent: true,
      getCloseHandler: () => this.close,
      buildProps: () => ({
        onClose: this.close,
        i18n: this.plugin.i18n,
      }),
    })
  }

  async init(): Promise<void> {
    if (this.destroyed) return
    await this.initAutoBackup()
    if (this.destroyed) return
    this.initNativeSyncRealtime()

    this._openHandler = () => this.open()
    window.addEventListener(CUSTOM_EVENTS.OPEN_S3_BACKUP, this._openHandler)

    // 触发 Vue 组件 mount 以注册 autoBackupTrigger 事件监听器
    this.modal.open()
    this.modal.close()
  }

  open(): void {
    this.modal.open()
  }

  /** 打开面板并请求执行一次思源同步 S3 检查（供跨功能事件调度） */
  openNativeSyncCheck(): void {
    this.nativeSyncCheckPending = true
    this.modal.open()
    // 面板已挂载（常驻实例）时直接执行，避免排队标记滞留
    if (this.nativeSyncCheckHandler) {
      this.nativeSyncCheckPending = false
      this.nativeSyncCheckHandler("manual")
    }
  }

  /** 面板注册检查执行器；面板卸载时传 null */
  setNativeSyncCheckHandler(handler: ((mode: NativeSyncCheckMode) => void) | null): void {
    this.nativeSyncCheckHandler = handler
    // 状态栏已开但还没有结论时补一次，避免首屏长时间停在「未检查」
    if (handler && this.nativeSyncStatusElement && !this.nativeSyncStatusResult) {
      this.requestNativeSyncRefresh()
    }
  }

  /** 消费一次待执行的检查请求（面板初始化后调用） */
  consumeNativeSyncCheckRequest(): boolean {
    if (!this.nativeSyncCheckPending) {
      return false
    }
    this.nativeSyncCheckPending = false
    return true
  }

  /**
   * 订阅内核同步事件（syncPending / syncing）。
   * `window.siyuan.ws` 是前端的 Model 实例，真正的 WebSocket 在其 `ws` 字段；
   * 思源断线重连会替换底层 socket，所以定时探测一次身份并重新挂监听。
   * 缺失时不报错：状态栏继续走原有定时刷新。
   */
  private initNativeSyncRealtime(): void {
    if (this.destroyed) return
    this.subscribeNativeSyncRealtime()
    this.timers.setInterval(() => this.subscribeNativeSyncRealtime(), NATIVE_SYNC_REALTIME_PROBE_MS)
  }

  /** 确保监听挂在当前底层 WebSocket 上（socket 未变时零开销） */
  private subscribeNativeSyncRealtime(): void {
    const model = (window as unknown as { siyuan?: { ws?: { ws?: unknown } } }).siyuan?.ws
    // 兼容旧版本直接把 WebSocket 挂在 window.siyuan.ws 上的形态
    const socket = model?.ws ?? model
    if (socket === this.nativeSyncRealtimeSocket) {
      return
    }
    this.nativeSyncDetachRealtime?.()
    this.nativeSyncDetachRealtime = null
    this.nativeSyncRealtimeSocket = socket ?? null

    const detach = attachSyncRealtimeListener(socket, (event) => this.handleNativeSyncRealtime(event))
    if (!detach) {
      if (!this.nativeSyncRealtimeWarned) {
        this.nativeSyncRealtimeWarned = true
        console.warn("[S3备份] 当前思源版本不提供同步事件广播，状态栏维持定时刷新")
      }
      return
    }
    this.nativeSyncDetachRealtime = detach
  }

  /**
   * 同步事件 → 状态栏即时状态。
   * 只改展示状态，不做文件扫描、不触发检查；异步检查结果到达后以结果为准（updateNativeSyncStatus 会清空覆盖）。
   */
  private handleNativeSyncRealtime(event: SyncRealtimeEvent): void {
    const win = window as unknown as { siyuan?: { config?: { sync?: { provider?: number } } } }
    const siyuan = win.siyuan
    const config = siyuan && siyuan.config
    const sync = config && config.sync
    const provider = sync?.provider
    if (provider !== SYNC_PROVIDER_S3) {
      this.setNativeSyncRealtimeStatus(null)
      return
    }

    if (event.kind === "pending") {
      this.setNativeSyncRealtimeStatus(event.pending ? "workspaceNewer" : "cloudUpToDate")
    } else if (event.phase === "start") {
      this.setNativeSyncRealtimeStatus("syncing")
    } else if (event.phase === "success") {
      this.setNativeSyncRealtimeStatus("cloudUpToDate")
    } else {
      this.setNativeSyncRealtimeStatus("syncFailed")
    }
  }

  /** 状态未变化时不重绘：syncPending 在连续编辑时可能高频重复广播 */
  private setNativeSyncRealtimeStatus(status: NativeSyncCheckStatus | null): void {
    if (this.nativeSyncRealtimeStatus === status) {
      return
    }
    this.nativeSyncRealtimeStatus = status
    this.renderNativeSyncStatus()
  }

  close = (): void => {
    this.modal.close()
  }

  /** 获取持久化存储实例（供 Vue 面板共用，避免重复创建） */
  getStorage(): S3BackupStorage {
    return this.storage
  }

  /** 共享 S3 连接档案（与文件管理、密码箱指向同一个注册表） */
  getS3Connections() {
    return getS3ConnectionStore(this.plugin)
  }

  // ========== 自动备份定时器 ==========

  private async initAutoBackup(): Promise<void> {
    try {
      const data = await this.storage.backupSettings.loadOrDefault()
      if (this.destroyed) return
      this.lastBackupTimestamp = data.lastBackupTimestamp || 0

      // loadOrDefault 已与 DEFAULT_BACKUP_SETTINGS 浅合并，字段保证完整
      if (data.autoBackupEnabled) {
        this.startAutoBackupTimer(data.backupFrequency, data.backupTime)
      }
    } catch (error) {
      console.error("[S3备份] 初始化自动备份失败:", error)
    }
  }

  public startAutoBackupTimer(backupFrequency: BackupFrequency, backupTime: string): void {
    if (this.destroyed) return
    this.stopAutoBackupTimer()

    this.lastExecutedHour = -1
    this.lastExecutedDateStr = ""
    this.backfillExecutionMarks(backupFrequency)

    const timerStartTime = Date.now()
    this.autoBackupTimer = this.timers.setInterval(() => {
      if (this.shouldTriggerBackup(backupFrequency, backupTime, timerStartTime, new Date())) {
        emitCustomEvent(AUTO_BACKUP_TRIGGER_EVENT)
      }
    }, AUTO_BACKUP_TICK_MS)
  }

  /** 用持久化的 lastBackupTimestamp 回填防重标记，防止程序重启后 daily/hourly 模式误触发 */
  private backfillExecutionMarks(backupFrequency: BackupFrequency): void {
    if (this.lastBackupTimestamp <= 0) {
      return
    }
    const lastBackupDate = new Date(this.lastBackupTimestamp)
    const todayStr = new Date().toDateString()
    if (lastBackupDate.toDateString() !== todayStr) {
      return
    }
    this.lastExecutedDateStr = todayStr
    if (backupFrequency === "hourly") {
      this.lastExecutedHour = lastBackupDate.getHours()
    }
  }

  /** 解析 "HH:mm" 格式的备份时间；格式异常返回 null，避免 NaN 使 daily 模式永不触发 */
  private parseBackupTime(backupTime: string): { hour: number, minute: number } | null {
    const parts = backupTime.split(":")
    if (parts.length < 2 || parts.some((p) => Number.isNaN(Number(p)))) {
      console.warn(`[S3备份] backupTime 格式异常: "${backupTime}"，跳过本次检查`)
      return null
    }
    return {
      hour: Number(parts[0]),
      minute: Number(parts[1]),
    }
  }

  /**
   * 判定本 tick 是否应触发自动备份；命中时同步写入防重标记（下次 tick 不再重复触发）。
   * 所有频率都要求定时器已运行 ≥ 1 分钟，避免程序启动瞬间立即误触发。
   */
  private shouldTriggerBackup(
    backupFrequency: BackupFrequency,
    backupTime: string,
    timerStartTime: number,
    now: Date,
  ): boolean {
    const timeSinceTimerStart = now.getTime() - timerStartTime
    const timeSinceLastBackup = now.getTime() - this.lastBackupTimestamp
    const timerReady = timeSinceTimerStart >= 60 * 1000

    switch (backupFrequency) {
      case "minute":
        return timerReady && timeSinceLastBackup >= 60 * 1000

      case "hourly": {
        // 用 lastExecutedHour 防重：setInterval 精度有限，精确匹配整点会因 tick 偏移而错过
        const currentHour = now.getHours()
        if (this.lastExecutedHour === currentHour || !timerReady || timeSinceLastBackup < 60 * 60 * 1000) {
          return false
        }
        this.lastExecutedHour = currentHour
        return true
      }

      case "daily": {
        const target = this.parseBackupTime(backupTime)
        if (!target) {
          return false
        }
        // 宽松窗口避免 setInterval 偏移错过目标时间；今天已执行过则不再触发
        const currentTotal = now.getHours() * 60 + now.getMinutes()
        const targetTotal = target.hour * 60 + target.minute
        if (
          currentTotal < targetTotal
          || !timerReady
          || this.lastExecutedDateStr === now.toDateString()
          || timeSinceLastBackup < 60 * 1000
        ) {
          return false
        }
        this.lastExecutedDateStr = now.toDateString()
        return true
      }
    }
    return false
  }

  public stopAutoBackupTimer(): void {
    this.timers.clear(this.autoBackupTimer)
    this.autoBackupTimer = null
  }

  public updateLastBackupTime(timestamp: number): void {
    this.lastBackupTimestamp = timestamp
    // 备份完成后立即恢复防重标记，避免长时间任务期间 busy 分支反复 resetExecutionMarks
    // 导致每天/每小时任务在完成后被下一分钟重复触发。
    const backupDate = new Date(timestamp)
    if (backupDate.toDateString() === new Date().toDateString()) {
      this.lastExecutedDateStr = backupDate.toDateString()
      this.lastExecutedHour = backupDate.getHours()
    }
  }

  /**
   * 回滚防重标记：自动备份触发被吞（忙时跳过/执行失败）时由面板调用，
   * 使下一个 tick 可重试；重试频率由 timeSinceLastBackup 守卫限幅，不会风暴
   */
  public resetExecutionMarks(): void {
    this.lastExecutedHour = -1
    this.lastExecutedDateStr = ""
  }

  public restartAutoBackupTimer(enabled: boolean, frequency: BackupFrequency, backupTime: string): void {
    this.stopAutoBackupTimer()
    if (enabled) {
      this.startAutoBackupTimer(frequency, backupTime)
    }
  }

  // ========== 工作区设置持久化 ==========

  /** 加载备份设置（loadOrDefault 已与 DEFAULT_BACKUP_SETTINGS 浅合并，字段保证完整） */
  async loadWorkspaceSettings(): Promise<BackupSettings> {
    try {
      return await this.storage.backupSettings.loadOrDefault()
    } catch {
      return {
        ...DEFAULT_BACKUP_SETTINGS,
        backupMode: { ...DEFAULT_BACKUP_SETTINGS.backupMode },
      }
    }
  }

  async saveWorkspaceSettings(settings: Partial<BackupSettings>): Promise<void> {
    // 串行执行 load-merge-save：并发调用交错读写会用过期快照覆盖刚写入的字段
    const task = this.saveChain.then(async () => {
      const existing = await this.storage.backupSettings.loadOrDefault()
      const saved = await this.storage.backupSettings.save({
        ...existing,
        ...settings,
      })
      if (!saved) {
        throw new Error("backup settings save failed")
      }
    })
    // 链上吞错防断链，错误仍通过 task 抛给当前调用方
    this.saveChain = task.catch(() => {})
    return task
  }

  /** 获取上次备份时间戳（运行时单一事实源，供设置持久化读取） */
  getLastBackupTimestamp(): number {
    return this.lastBackupTimestamp
  }

  // ========== 思源同步 S3：底部状态栏 ==========

  /** 面板 i18n 分片（思源把插件文案平铺成一张表：key → 文案） */
  private get i18n(): Record<string, string> {
    return (this.plugin.i18n ?? {}) as Record<string, string>
  }

  /**
   * 应用状态栏设置（显隐 + 自动刷新间隔）。
   * 幂等：面板初始化与设置变更都会调用，内部先停旧定时器再按新值重建，
   * 因此反复调用不会叠加多条定时器。
   */
  applyNativeSyncStatusSettings(show: boolean, refreshMinutes: number): void {
    this.stopNativeSyncStatusTimer()
    if (show) {
      this.ensureNativeSyncStatusElement()
    } else {
      this.removeNativeSyncStatusElement()
    }
    if (show && refreshMinutes > 0) {
      this.nativeSyncStatusTimer = this.timers.setInterval(
        () => this.requestNativeSyncRefresh(),
        refreshMinutes * 60 * 1000,
      )
    }
    this.renderNativeSyncStatus()
  }

  /** 面板每次检查完成后回调：更新结论并重绘状态栏（权威结果覆盖实时事件状态） */
  updateNativeSyncStatus(result: NativeSyncCheckResult): void {
    this.nativeSyncRealtimeStatus = null
    this.nativeSyncStatusResult = result
    this.nativeSyncStatusCheckedAt = Date.now()
    this.renderNativeSyncStatus()
  }

  /** 定时触发的静默刷新：复用面板注册的检查执行器，不弹面板、不做全量对账 */
  private requestNativeSyncRefresh(): void {
    if (!this.nativeSyncCheckHandler) {
      return
    }
    this.nativeSyncCheckHandler("background")
  }

  private ensureNativeSyncStatusElement(): void {
    if (this.nativeSyncStatusElement) {
      return
    }
    if (typeof this.plugin.addStatusBar !== "function") {
      console.warn("[S3备份] 当前思源版本不支持 addStatusBar，状态栏显示已跳过")
      return
    }
    injectStyle(NATIVE_SYNC_STATUS_STYLE_ID, NATIVE_SYNC_STATUS_CSS)
    const element = document.createElement("div")
    element.className = NATIVE_SYNC_STATUS_CLASS
    element.innerHTML = NATIVE_SYNC_STATUS_HTML
    element.addEventListener("click", this.handleNativeSyncStatusClick)
    // 思源官方 API：把条目挂到状态栏右侧；返回的句柄用于移除
    this.nativeSyncStatusElement = this.plugin.addStatusBar({
      element,
      position: "right",
    })
    this.renderNativeSyncStatus()
  }

  private removeNativeSyncStatusElement(): void {
    if (!this.nativeSyncStatusElement) {
      return
    }
    this.nativeSyncStatusElement.remove()
    this.nativeSyncStatusElement = null
  }

  private stopNativeSyncStatusTimer(): void {
    this.timers.clear(this.nativeSyncStatusTimer)
    this.nativeSyncStatusTimer = null
  }

  /** 按最新结论重绘状态栏条目（图标 + 颜色 + tooltip）；条目不存在时无事发生 */
  private renderNativeSyncStatus(): void {
    const handle = this.nativeSyncStatusElement
    if (!handle) {
      return
    }
    // addStatusBar 可能返回包裹层而不是我们传进去的节点：两种形态都定位到真正带类名的根
    const root = handle.classList?.contains(NATIVE_SYNC_STATUS_CLASS)
      ? handle
      : handle.querySelector<HTMLElement>(`.${NATIVE_SYNC_STATUS_CLASS}`)
    if (!root) {
      return
    }
    const status = this.nativeSyncRealtimeStatus ?? this.nativeSyncStatusResult?.status ?? null
    const labelKey = nativeSyncStatusLabelKey(status)
    const statusText = this.i18n[labelKey] || labelKey

    root.dataset.nativeSyncStatus = status ?? "unknown"
    // 条目本身不显示文字：形状 + 颜色表达状态，完整文案只进 tooltip / aria-label
    const iconNode = root.querySelector(`.${NATIVE_SYNC_STATUS_CLASS}__icon`)
    if (iconNode) {
      const iconHTML = getIconHTML(nativeSyncStatusIconName(status), 16)
      if (iconHTML) {
        iconNode.innerHTML = iconHTML
      } else {
        // 图标数据缺失时退化为一个 ASCII 标记，绝不回落成中文文字
        iconNode.textContent = "?"
      }
    }
    root.setAttribute("aria-label", statusText)
    root.title = this.buildNativeSyncStatusTooltip(statusText)
  }

  /** tooltip：结论 + 云端快照时间/设备 + 上次检查时刻 + 点击提示（三段文案均来自 i18n） */
  private buildNativeSyncStatusTooltip(statusText: string): string {
    const i18n = this.i18n
    const cloud = this.nativeSyncStatusResult?.cloud
    const cloudText = cloud
      ? `${formatTime(cloud.created)}${cloud.systemName ? ` · ${cloud.systemName}` : ""}`
      : (i18n.notSet || "-")
    const checkedText = this.nativeSyncStatusCheckedAt > 0
      ? formatTime(this.nativeSyncStatusCheckedAt)
      : (i18n.nativeSyncNever || "-")
    return (i18n.nativeSyncStatusTooltip || "{status}")
      .replace("{status}", statusText)
      .replace("{cloud}", cloudText)
      .replace("{checked}", checkedText)
  }

  /** 点击状态栏条目：打开面板并立刻检查一次（与浮框「检查同步」同一入口） */
  private readonly handleNativeSyncStatusClick = (): void => {
    this.openNativeSyncCheck()
  }

  // ========== 生命周期 ==========

  destroy(): void {
    this.destroyed = true
    this.stopAutoBackupTimer()
    this.stopNativeSyncStatusTimer()
    this.nativeSyncDetachRealtime?.()
    this.nativeSyncDetachRealtime = null
    this.nativeSyncRealtimeSocket = null
    this.nativeSyncRealtimeStatus = null
    this.removeNativeSyncStatusElement()
    removeStyle(NATIVE_SYNC_STATUS_STYLE_ID)
    this.nativeSyncCheckHandler = null
    this.nativeSyncCheckPending = false
    // 注册表全量兜底清理，防止未来新增定时器后遗漏单独 stop 逻辑
    this.timers.clearAll()
    if (this._openHandler) {
      window.removeEventListener(CUSTOM_EVENTS.OPEN_S3_BACKUP, this._openHandler)
      this._openHandler = null
    }
    this.modal.destroy()
    // 释放模块级单例引用，避免卸载后 Vue 面板拿到失效实例
    setS3BackupInstance(null)
  }
}

/**
 * 打开 S3 备份面板并执行一次思源同步 S3 检查（App.vue 跨功能调度入口）
 */
export function openS3BackupNativeSyncCheck(): void {
  getS3BackupInstance()?.openNativeSyncCheck()
}

/**
 * 注册 S3 备份功能
 */
export function registerS3Backup(plugin: Plugin): void {
  // 重复注册防护：先销毁旧实例，避免定时器/监听器/persistent Modal 泄漏
  getS3BackupInstance()?.destroy()
  const instance = new S3Backup(plugin)
  setS3BackupInstance(instance)
  // 挂到 plugin 实例供 onunload() 销毁钩子调用（缺失会导致定时器与事件监听器泄漏）
  ;(plugin as any).__s3Backup = instance
  instance.init().catch((err) => {
    console.error("[S3备份] 初始化失败:", err)
  })
}
