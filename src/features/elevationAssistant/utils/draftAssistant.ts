/**
 * 提权助手 - 编辑器诊断自动填充决策（纯函数）
 *
 * 编辑已有工具不得用诊断推荐值覆盖用户已保存的名称/工作目录/提权意图；
 * 新增模式也只在诊断目标与当前草稿路径一致时才套用推荐值。
 */
import type {
  PermissionDiagnosis,
  ToolDraft,
} from "../types"
import { suggestToolName } from "./shortcut"
import {
  defaultWorkingDir,
  normalizeTargetPath,
} from "./validation"

export interface DraftTouchState {
  name: boolean
  workingDir: boolean
  requireAdmin: boolean
}

export function isSameDiagnosisTarget(
  diagnosisPath: string | null | undefined,
  currentPath: string | null | undefined,
): boolean {
  // Windows 路径大小写不敏感
  const diagnosed = normalizeTargetPath(diagnosisPath || "").toLowerCase()
  const current = normalizeTargetPath(currentPath || "").toLowerCase()
  return !!diagnosed && diagnosed === current
}

/** 诊断对象对应的目标路径（优先显式传入，其次诊断自带的 targetPath） */
export function resolveDiagnosisTarget(
  diagnosis: PermissionDiagnosis | null | undefined,
  diagnosisPath?: string | null,
): string {
  return normalizeTargetPath(diagnosisPath || diagnosis?.targetPath || "")
}

/** 只有新增模式、诊断存在且目标与当前路径一致时才返回要套用的字段补丁 */
export function computeDraftAutoFill(input: {
  editing: boolean
  draft: ToolDraft
  diagnosis: PermissionDiagnosis | null | undefined
  diagnosisPath?: string | null
  touched: DraftTouchState
  fallbackName: string
}): Partial<ToolDraft> {
  const diagnosis = input.diagnosis
  if (input.editing || !diagnosis) return {}
  const target = resolveDiagnosisTarget(diagnosis, input.diagnosisPath)
  if (!isSameDiagnosisTarget(target, input.draft.path)) return {}

  const patch: Partial<ToolDraft> = {}
  if (!input.touched.requireAdmin) {
    patch.requireAdmin = diagnosis.recommendedElevate
  }
  if (!input.touched.name) {
    patch.name = suggestToolName(input.draft.path, input.fallbackName)
  }
  if (!input.touched.workingDir) {
    patch.workingDir = defaultWorkingDir(input.draft.path)
  }
  return patch
}
