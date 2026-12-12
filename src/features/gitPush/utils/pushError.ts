// 远程操作错误 → 可操作提示（push / pull 共用单一真源）
//
// 为什么需要：git 的失败输出是英文且面向终端，用户看不懂「怎么办」。执行器还会在首行加
// 「git 命令执行失败（exit code: N）」这类合成信息，导致输出面板的摘要永远没有信息量。
// 本模块把常见失败映射成「原因 + 下一步动作」，并保留原始错误供排查与 AI 分析。
//
// 约定：增强后的文本**第一行**就是用户该看到的结论（`opSummary` 取首个非合成行），
// 原始错误放在最后，逐字保留（便于搜 issue / 交给 AI 分析）。

/** 推送被拒：远程有本地没有的提交，或分支被保护/钩子拒绝 */
const PUSH_REJECTED_RE = /non-fast-forward|fetch first|stale info|\[rejected\]|failed to push some refs/i
/** 分支保护 / 服务端钩子 / 引用锁冲突（不是网络问题，重试无用） */
const PUSH_PROTECTED_RE = /protected branch|GH006|pre-receive hook declined|hook declined|refusing to allow|cannot lock ref/i
/** 认证失败：令牌缺失/过期/权限不足，或没有可交互终端 */
const AUTH_RE = /authentication failed|could not read Username|could not read Password|terminal prompts disabled|returned error: 40[13]|permission denied|403 Forbidden|401 Unauthorized/i
/** 仓库不存在 / 无权限访问（地址错、仓库被删、token 无该库权限） */
const REPO_NOT_FOUND_RE = /repository not found|does not appear to be a git repository|returned error: 404|remote: Not Found/i
/** detached HEAD：git push 的 HEAD refspec 没有分支可对应 */
const DETACHED_RE = /not currently on a branch|detached HEAD/i

/**
 * 给远程操作失败文本补上可操作的中文结论。
 *
 * @param action 操作类型（push / pull）
 * @param msg 原始错误（执行器已剔除进度行）
 * @returns 增强后的多行文本；未命中任何已知模式时原样返回
 */
export function enhanceRemoteError(action: "push" | "pull", msg: string): string {
  if (action === "pull") {
    if (/fast-forward|non-fast-forward/i.test(msg)) {
      return `拉取失败（本地与远程提交历史已分叉，无法快进合并）。\n`
        + `请在项目卡片「远程」行点击同步徽章（↑/↓），在「远程差异提交」中查看双方提交后选择「合并远程提交」；`
        + `合并产生冲突时可在卡片冲突区块逐文件保留本地/远程版本。\n`
        + `原始错误: ${msg}`
    }
    // 未能解析当前分支时退回裸 pull，非默认上游远程会报 "did not specify a branch"
    if (/did not specify a branch/i.test(msg)) {
      return `拉取失败（无法确定当前分支，且该远程不是当前分支的默认上游）。\n请确认仓库不处于 detached HEAD 或空仓库状态后重试。\n原始错误: ${msg}`
    }
    return msg
  }

  if (AUTH_RE.test(msg)) {
    return `推送失败：身份认证未通过（令牌缺失、过期或没有该仓库的写权限）。\n`
      + `请到项目「编辑」里选择/配置推送账号（令牌需具备 repo 写权限），或检查系统 Git 凭据助手；确认后重试。\n`
      + `原始错误: ${msg}`
  }
  if (PUSH_PROTECTED_RE.test(msg)) {
    return `推送失败：远程分支受保护或被服务端钩子拒绝。\n`
      + `请到代码平台检查该分支的保护规则/推送权限（部分平台禁止直接 push 到默认分支，需走合并请求）。\n`
      + `原始错误: ${msg}`
  }
  if (PUSH_REJECTED_RE.test(msg)) {
    return `推送被拒绝：远程已有本地没有的提交（或该分支已被其他客户端改写）。\n`
      + `请先点「刷新远程」→ 在远程差异里拉取/合并 → 再推送；确认要覆盖远端历史时再用「强制推送」。\n`
      + `原始错误: ${msg}`
  }
  if (REPO_NOT_FOUND_RE.test(msg)) {
    return `推送失败：远程仓库不存在或当前账号无权访问。\n`
      + `请检查项目远程地址是否正确（git remote -v），以及令牌/SSH 密钥对应的账号是否有该仓库权限。\n`
      + `原始错误: ${msg}`
  }
  if (DETACHED_RE.test(msg)) {
    return `推送失败：当前处于 detached HEAD，没有可推送的分支名。\n`
      + `请先切到一个本地分支（或在「全部分支」模式下推送，实际推的是各本地分支）。\n`
      + `原始错误: ${msg}`
  }
  return msg
}

/**
 * 输出摘要里需要跳过的「合成首行」：执行器在 git 原始输出之前加的原因行，
 * 对用户没有信息量（真正的 `fatal:` / `! [rejected]` 在其后）。
 */
export const SYNTHETIC_ERROR_LINE_RE = /^git 命令(执行失败|超时|启动失败)/
