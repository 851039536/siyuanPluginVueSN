// 审阅流版本化取数的公共规则：只把与当前工作区代数一致的结果交给视图。

/**
 * 取数期间版本可能继续前进（写操作完成、外部编辑被探测到）。
 * 本条请求若返回时已经不是当前版本，就按当前版本再取；直到「取数时版本 === 返回时版本」
 * 才把结果交给调用方，避免旧快照落表后没有下一次刷新来纠正。
 *
 * @param opts.getVersion 当前版本（响应式 ref 的 value getter）
 * @param opts.load 按指定版本发起一次取数；版本只用于快照判断，不参与 git 参数
 * @param opts.isCurrent 请求代次是否仍有效（被 force 新请求取代时返回 false）
 * @returns 最新且稳定的结果；被更新代次取代时返回 null
 */
export async function loadLatestAtVersion<T>(opts: {
  getVersion: () => number
  load: (version: number) => Promise<T>
  isCurrent?: () => boolean
}): Promise<{ value: T, version: number } | null> {
  const isCurrent = opts.isCurrent ?? (() => true)
  while (isCurrent()) {
    const version = opts.getVersion()
    const value = await opts.load(version)
    if (!isCurrent()) return null
    if (opts.getVersion() === version) return {
      value,
      version,
    }
  }
  return null
}
