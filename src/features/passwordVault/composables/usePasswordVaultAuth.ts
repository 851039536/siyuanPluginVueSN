// 密码箱认证层 composable — 登录/首次创建、主密码校验、换密、KDF 强度升级
//
// 主密码只在本文件的入参里短暂出现；会话内只保留不可导出的 CryptoKey。
// 换密与 KDF 升级共用 `rotateCredentials`：先写密文、后写验证槽，
// 中断态由 openVaultSession 的「持有密钥」兜底自愈。
import {
  createVaultSession,
  entries,
  isFirstTime,
  loadVaultMeta,
  notifyVaultChanged,
  openVaultSession,
  passwordHint,
  refreshBackupKey,
  requireStorage,
  rotateVaultData,
  savedHash,
  undecryptableCount,
  vaultIterations,
  vaultLogText,
  writeIterations,
} from "./usePasswordVaultData"
import { reportOperation } from "@/utils/operationLog"
import { hashMasterPassword } from "../utils/crypto"
import {
  normalizeKdfIterations,
  TARGET_PBKDF2_ITERATIONS,
} from "../types/storage"

/**
 * 处理登录 / 首次创建主密码
 * @returns 错误文本（空字符串表示成功）
 */
async function login(inputPassword: string, hint?: string): Promise<string> {
  if (!inputPassword.trim()) {
    return ""
  }
  const creating = isFirstTime.value
  const startedAt = Date.now()
  // 日志只记行为与条目数：主密码、密码提示与其哈希一律不进入记录
  const spec = {
    module: "passwordVault" as const,
    action: creating ? "vault.create" : "vault.unlock",
    title: vaultLogText(creating ? "logVaultCreate" : "logVaultUnlock"),
  }
  try {
    const result = await (creating
      ? createVaultSession(inputPassword, hint)
      : openVaultSession(inputPassword))
    reportOperation(spec, {
      outcome: result ? "failed" : "success",
      // 失败文本均来自本模块既有安全文案（如“密码错误，请重试”），不含输入内容
      ...(result
        ? { error: result }
        : { facts: [{ label: vaultLogText("logFactEntries"), value: String(entries.value.length) }] }),
      durationMs: Date.now() - startedAt,
    })
    return result
  } catch (error) {
    reportOperation(spec, {
      outcome: "failed",
      error: vaultLogText(creating ? "logVaultCreateFailed" : "logVaultUnlockFailed"),
      durationMs: Date.now() - startedAt,
    })
    throw error
  }
}

/** 校验主密码是否正确（用于导出等二次确认） */
async function verifyMasterPassword(inputPassword: string): Promise<boolean> {
  const verification = await requireStorage().loadVerificationData()
  if (!verification.hash || !verification.verifySalt) {
    return false
  }
  const hash = await hashMasterPassword(
    inputPassword,
    verification.verifySalt,
    verification.iterations,
  )
  return hash === verification.hash
}

/**
 * 换密 / 提升 KDF 强度的共同实现。
 *
 * 顺序：校验当前密码 → 用新密钥重写全部密文 → 写验证槽 → 重建备份密钥 → 通知备份。
 * 盐保持稳定（见 rotateVaultData 注释），使中断态可用新密码自愈。
 *
 * @returns 错误/提示文本（空字符串表示完全成功）
 */
async function rotateCredentials(
  currentPassword: string,
  nextPassword: string,
  iterations: number,
): Promise<string> {
  const storage = requireStorage()
  const verification = await storage.loadVerificationData()
  if (!verification.hash || !verification.verifySalt || !verification.encryptionSalt) {
    return "数据损坏"
  }

  const currentHash = await hashMasterPassword(
    currentPassword,
    verification.verifySalt,
    verification.iterations,
  )
  if (currentHash !== verification.hash) {
    return "当前密码错误"
  }

  const targetIterations = Math.max(
    normalizeKdfIterations(iterations),
    normalizeKdfIterations(verification.iterations),
    normalizeKdfIterations(writeIterations.value),
  )

  // 1) 先写密文（失败时验证槽还没动，旧密码仍完全有效）
  const rotated = await rotateVaultData(nextPassword, targetIterations)
  if (!rotated) {
    return "保存失败，请重试"
  }

  // 2) 再写验证槽；写入失败也不至于锁死：新密码能解密数据，下次登录会自愈
  const nextHash = await hashMasterPassword(
    nextPassword,
    verification.verifySalt,
    targetIterations,
  )
  let saved = await storage.masterPassword.save({
    hash: nextHash,
    iterations: targetIterations,
  })
  if (!saved) {
    saved = await storage.masterPassword.save({
      hash: nextHash,
      iterations: targetIterations,
    })
  }

  savedHash.value = nextHash
  vaultIterations.value = targetIterations
  writeIterations.value = targetIterations
  await refreshBackupKey(nextPassword)
  notifyVaultChanged()

  return saved ? "" : "密钥已更新，但验证记录写入失败；下次登录请使用新密码（会自动修复）"
}

/**
 * 修改主密码（重新加密所有条目）
 * @returns 错误文本（空字符串表示成功）
 */
async function changePassword(oldPassword: string, newPassword: string): Promise<string> {
  if (!oldPassword || !newPassword) {
    return "请填写所有字段"
  }
  const startedAt = Date.now()
  const spec = {
    module: "passwordVault" as const,
    action: "vault.changePassword",
    title: vaultLogText("logChangePassword"),
  }
  // 改密本身就要全量重加密，顺手把强度提升到目标值（不额外增加开销）
  try {
    const result = await rotateCredentials(
      oldPassword,
      newPassword,
      TARGET_PBKDF2_ITERATIONS,
    )
    reportOperation(spec, {
      outcome: result ? "failed" : "success",
      // 失败文本来自 rotateCredentials 的固定安全文案，不携带新旧主密码
      ...(result
        ? { error: result }
        : { facts: [{ label: vaultLogText("logFactEntries"), value: String(entries.value.length) }] }),
      durationMs: Date.now() - startedAt,
    })
    return result
  } catch (error) {
    reportOperation(spec, {
      outcome: "failed",
      error: vaultLogText("logChangePasswordFailed"),
      durationMs: Date.now() - startedAt,
    })
    throw error
  }
}

/**
 * 把 KDF 迭代数提升到目标值（主密码不变；需用户显式触发）
 * @returns 错误/提示文本（空字符串表示无需升级或已成功）
 */
async function upgradeEncryption(password: string): Promise<string> {
  if (vaultIterations.value >= TARGET_PBKDF2_ITERATIONS) {
    return ""
  }
  const startedAt = Date.now()
  const spec = {
    module: "passwordVault" as const,
    action: "vault.upgradeEncryption",
    title: vaultLogText("logUpgradeEncryption"),
  }
  try {
    const result = await rotateCredentials(password, password, TARGET_PBKDF2_ITERATIONS)
    reportOperation(spec, {
      outcome: result ? "failed" : "success",
      ...(result
        ? { error: result }
        : { facts: [{ label: vaultLogText("logFactEntries"), value: String(entries.value.length) }] }),
      durationMs: Date.now() - startedAt,
    })
    return result
  } catch (error) {
    reportOperation(spec, {
      outcome: "failed",
      error: vaultLogText("logUpgradeFailed"),
      durationMs: Date.now() - startedAt,
    })
    throw error
  }
}

/**
 * 密码箱认证层 composable（复用数据层单例状态）
 */
export function usePasswordVaultAuth() {
  return {
    // 状态
    isFirstTime,
    passwordHint,
    undecryptableCount,
    vaultIterations,
    writeIterations,
    // 认证操作
    loadVaultMeta,
    login,
    verifyMasterPassword,
    changePassword,
    upgradeEncryption,
  }
}
