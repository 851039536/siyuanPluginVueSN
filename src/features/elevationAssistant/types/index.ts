/**
 * 提权助手 - 类型定义与弹窗管理器
 */
import type { Plugin } from "siyuan"
import type { ModalAppInstance } from "@/utils/vueAppHelper"
import { createModalVueApp } from "@/utils/vueAppHelper"
import ElevationAssistantPanel from "../index.vue"
import { WindowsShellService } from "../managers/WindowsShell"

export type ShortcutLocation = "desktop" | "programs" | "custom"

export type ManifestLevel =
  | "asInvoker"
  | "highestAvailable"
  | "requireAdministrator"
  | "unknown"

export type ElevationRecommendation =
  | "required"
  | "recommended"
  | "notRequired"
  | "unknown"

export type IntegrityLevel =
  | "low"
  | "medium"
  | "mediumPlus"
  | "high"
  | "system"
  | "protected"
  | "unknown"

/** PE 文件架构 */
export type PeArch = "x86" | "x64" | "arm64" | "unknown"

/** manifest 来源 */
export type ManifestSource = "embedded" | "external" | "none" | "unreadable"

/** 诊断结论原因码（单一来源，manifest 解析与 UI 展示共用） */
export type DiagnosisReasonCode =
  | "manifestRequireAdministrator"
  | "manifestHighestAvailable"
  | "manifestAsInvoker"
  | "manifestUiAccess"
  | "manifestMissing"
  | "unsupportedFile"
  | "readError"
  | "parseError"

/** 系统调用失败原因（PowerShell / 原生命令共用） */
export type ShellFailureKind = "env" | "timeout" | "powershell" | "unknown"

/** 快捷方式检测状态：未检测 / 存在 / 已丢失 / 文件无效 / 无法检测 */
export type ShortcutState = "unknown" | "exists" | "missing" | "invalid" | "error"

export interface ShortcutStatus {
  state: ShortcutState
  valid: boolean
  runAsAdmin: boolean
  error?: string
}

export interface ShortcutRecord {
  path: string
  location: ShortcutLocation
  runAsAdmin: boolean
  createdAt: number
}

export interface ElevationTool {
  id: string
  name: string
  path: string
  args: string
  workingDir: string
  /** 用户选择的快捷方式提权意图 */
  requireAdmin: boolean
  shortcuts: ShortcutRecord[]
  createdAt: number
  updatedAt: number
  lastRunAt?: number
}

export interface PermissionDiagnosis {
  /** 本次诊断对应的目标路径（仅内存使用，不落盘） */
  targetPath?: string
  checkedAt: number
  exists: boolean
  kind: "exe" | "other" | "missing" | "error"
  arch: PeArch
  size: number
  manifestSource: ManifestSource
  manifestLevel: ManifestLevel
  uiAccess: boolean
  requiresAdmin: boolean
  recommendedElevate: boolean
  recommendation: ElevationRecommendation
  reasonCode: DiagnosisReasonCode
  error?: string
}

export interface PrivilegeStatus {
  isAdmin: boolean
  integrity: IntegrityLevel
  integritySid: string
  user: string
  uacEnabled: boolean | null
  checkedAt: number
}

export type PrivilegeResult =
  | { ok: true, status: PrivilegeStatus }
  | { ok: false, kind: ShellFailureKind, message?: string }

export interface CreateShortcutParams {
  /** 不含 .lnk 后缀 */
  fileName: string
  targetPath: string
  args: string
  workingDir: string
  location: ShortcutLocation
  customDir: string
  runAsAdmin: boolean
  overwrite: boolean
}

export type ShortcutFailureKind =
  | "exists"
  | "invalid"
  | "location"
  | "limit"
  | ShellFailureKind

export type CreateShortcutOutcome =
  | { ok: true, path: string, runAsAdmin: boolean }
  | { ok: false, kind: ShortcutFailureKind, message?: string }

export type RunOutcome =
  | { ok: true, pid?: number }
  | {
    ok: false
    kind: "canceled" | ShellFailureKind
    message?: string
  }

/** 编辑器中维护的表单草稿 */
export interface ToolDraft {
  name: string
  path: string
  args: string
  workingDir: string
  requireAdmin: boolean
  location: ShortcutLocation
  customDir: string
}

/** 程序扫描来源 */
export type ProgramScanSource = "startMenu" | "desktop" | "appPaths" | "process"

export interface ProgramCandidate {
  name: string
  path: string
  source: ProgramScanSource
}

export type ProgramScanOutcome =
  | { ok: true, programs: ProgramCandidate[], truncated: boolean, warnings: string[] }
  | { ok: false, kind: ShellFailureKind, message?: string }

/** 提权助手管理器：persistent Modal（不再占用侧边 Dock），持有 shell 生命周期 */
export class ElevationAssistant {
  private plugin: Plugin
  private modal: ModalAppInstance
  private readonly shell = new WindowsShellService()

  constructor(plugin: Plugin) {
    this.plugin = plugin
    const i18n = this.plugin.i18n?.elevationAssistant as unknown as Record<string, string> | undefined
    this.modal = createModalVueApp(ElevationAssistantPanel, {
      maskId: "elevation-assistant-mask",
      width: "560px",
      height: "80vh",
      // 持久模式：关闭只隐藏，保留工具列表/诊断状态，避免每次重开重新加载
      persistent: true,
      getCloseHandler: () => this.close,
      buildProps: () => ({
        i18n: i18n || {},
        plugin: this.plugin,
        shell: this.shell,
      }),
    })
  }

  /** 打开提权助手弹窗（状态栏功能列表入口调用） */
  public open(): void {
    this.modal.open()
  }

  public close = (): void => {
    this.modal.close()
  }

  public destroy(): void {
    this.modal.destroy()
    this.shell.dispose()
  }
}
