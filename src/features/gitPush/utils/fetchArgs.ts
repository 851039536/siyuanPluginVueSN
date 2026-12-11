// 后台「需同步」检查的 fetch 参数构造（纯函数，便于单测）
//
// 为什么不直接沿用 `fetch --prune <remote>`：
//   1. `--prune` 会拉全部 heads/tags/submodules，而判定 ahead/behind 只需要当前分支；
//      多分支/多 tag 仓库会白拉大量对象。
//   2. `--prune` 与单分支 refspec 组合时容易误删其他跟踪 ref —— 手动「刷新远程」
//      仍走 `fetch --prune`（现同样带 `FETCH_BASE_FLAGS`，见下）负责清理，后台检查刻意不传。
//   3. `--no-write-fetch-head` / `--no-auto-gc` 避免后台检查改写 FETCH_HEAD 与触发 gc
//      （二者分别需要 Git 2.29+ / 2.23+，调用方按「失败回退」处理）。

/**
 * 基础开关：不拉 tag、不递归子模块（所有支持的 git 版本都有）。
 *
 * 手动「刷新远程」也复用这组开关：状态刷新只需要 `refs/remotes`，
 * 逐个远程拉全量 tag / 子模块是纯网络浪费（tag 多、带子模块的仓库尤其明显）。
 */
export const FETCH_BASE_FLAGS = ["--no-tags", "--no-recurse-submodules"]

/** 可选开关：老版本 git 可能报 unknown option，需回退到只带 BASE_FLAGS */
const OPTIONAL_FLAGS = ["--no-write-fetch-head", "--no-auto-gc"]

/**
 * 构造后台检查的单分支 fetch 参数。
 *
 * 结果形如：
 *   ["fetch", "--no-tags", "--no-recurse-submodules", "--no-write-fetch-head",
 *    "--no-auto-gc", "origin", "+refs/heads/main:refs/remotes/origin/main"]
 *
 * @param opts.optionalFlags 是否带可选开关（默认 true；已知 git 版本不支持时传 false）
 */
export function buildBranchFetchArgs(
  remote: string,
  branch: string,
  opts?: { optionalFlags?: boolean },
): string[] {
  const optionalFlags = opts?.optionalFlags ?? true
  return [
    "fetch",
    ...FETCH_BASE_FLAGS,
    ...(optionalFlags ? OPTIONAL_FLAGS : []),
    remote,
    `+refs/heads/${branch}:refs/remotes/${remote}/${branch}`,
  ]
}

/** git 对未知开关的报错（大小写与措辞随版本略有差异，统一按子串判定） */
export function isUnknownOptionError(message: string): boolean {
  return /unknown option|unrecognized option/i.test(message)
}

/**
 * 全量刷新（手动「刷新远程」/ 批量）的 fetch 参数。
 *
 * `--no-write-fetch-head` 让同一仓库的多远程并行刷新不再抢 `FETCH_HEAD.lock`
 * （应用侧不读 FETCH_HEAD；分支比较全走显式 refspec/for-each-ref）。
 * 该开关需 Git 2.29+：调用方在 unknown option 时去掉它重试一次，并记住结果。
 *
 * @param opts.optionalFlags 是否带 `--no-write-fetch-head`（默认 true）
 */
export function buildFullFetchArgs(remote: string, opts?: { optionalFlags?: boolean }): string[] {
  const optionalFlags = opts?.optionalFlags ?? true
  return [
    "fetch",
    "--prune",
    ...FETCH_BASE_FLAGS,
    ...(optionalFlags ? ["--no-write-fetch-head"] : []),
    remote,
  ]
}

/**
 * 远端不存在该分支的报错（首次推送 / 本地新分支尚未 push）。
 *
 * 这不是「检查失败」：远程本来就没有这个 ref，fetch 必然报错。调用方应把它归为
 * 「无法判定 / noUpstream」而不是失败数，否则每个首次推送的正常项目都会被显示成
 * 「N 个检查失败」。
 */
export function isMissingRemoteRefError(message: string): boolean {
  return /couldn't find remote ref|remote ref does not exist/i.test(message)
}
