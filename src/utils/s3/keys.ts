/**
 * S3 对象 key 拼接（共享层纯函数）
 *
 * 从 s3Backup/utils.ts 的 buildS3Key 中抽出的通用拼接部分：
 * 各功能模块（s3Backup / 密码箱备份等）都需要「prefix + 子目录 + 相对路径」的 key 规则，
 * 但默认值兜底属于各自业务，不放在这里。
 */

/**
 * 拼接 S3 key：逐段去除首尾斜杠、丢弃空段，用 `/` 连接。
 *
 * @example
 * joinS3KeyPath("siyuan-backup/", "password-vault/", "vault-1.json")
 * // => "siyuan-backup/password-vault/vault-1.json"
 */
export function joinS3KeyPath(...segments: Array<string | null | undefined>): string {
  return segments
    .map((segment) => (segment ?? "").replace(/^\/+|\/+$/g, ""))
    .filter((segment) => segment.length > 0)
    .join("/")
}
