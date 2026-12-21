// 操作反馈显示偏好（纯数值钳位，零运行时依赖）

/** 成功结果默认停留 5 秒；倒计时结束后自动收起 */
export const DEFAULT_SUCCESS_AUTO_CLOSE_SECONDS = 5

/** 0 = 不自动关闭；上限避免误操作把完成提示永久钉在卡片上 */
export const MIN_SUCCESS_AUTO_CLOSE_SECONDS = 0
export const MAX_SUCCESS_AUTO_CLOSE_SECONDS = 60

/**
 * 把存储值/设置输入归一化为可用秒数。
 * 空值与非法数字回落默认值；越界钳位；小数四舍五入到整秒。
 */
export function clampSuccessAutoCloseSeconds(raw: unknown): number {
  if (raw === null || raw === undefined || raw === "") return DEFAULT_SUCCESS_AUTO_CLOSE_SECONDS
  const n = Number(raw)
  if (!Number.isFinite(n)) return DEFAULT_SUCCESS_AUTO_CLOSE_SECONDS
  return Math.max(
    MIN_SUCCESS_AUTO_CLOSE_SECONDS,
    Math.min(MAX_SUCCESS_AUTO_CLOSE_SECONDS, Math.round(n)),
  )
}
