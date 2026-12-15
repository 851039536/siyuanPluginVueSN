/**
 * 文档分析功能 - 格式化工具
 */

/**
 * 格式化内容字符量为可读字符串，文案模板由 i18n 提供（避免硬编码中文单位）
 * @param count 字符量
 * @param tplNormal 小于 1 万的模板，占位符 {count}=原始字符量（如 "{count} 字符"）
 * @param tplLarge 大于等于 1 万的模板，占位符 {countTenK}=万单位 / {countK}=千单位（如 "{countTenK} 万字符" / "{countK}k chars"）
 */
export function formatWordCount(count: number, tplNormal: string, tplLarge: string): string {
  if (count < 10000) return tplNormal.replace("{count}", String(count))
  return tplLarge
    .replace("{countTenK}", (count / 10000).toFixed(1))
    .replace("{countK}", (count / 1000).toFixed(1))
}
