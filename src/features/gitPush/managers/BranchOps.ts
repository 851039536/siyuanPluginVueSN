// gitPush 分支生命周期：新建 / 重命名 / 设置上游。
//
// 只做「参数预校验 + 命令编排」，不做 UI 与缓存失效：
//   · 写锁由门面 GitPushManager 统一包（同 switchBranch / deleteBranch）；
//   · 查询失效由 useGitOps 的包装函数负责（markWrite / setBranch / bumpCardRefresh）。
//
// 为什么预校验都放在 git 之前：git 对非法分支名、重名、不存在的起始点只会给英文报错，
// 中文用户很难判断该改哪里；这里提前拦成中文消息，同时避免半执行的写操作。
import type { GitExecutor } from "./GitExecutor"

export interface CreateBranchOptions {
  /** 起始点：分支名 / Tag / 提交 sha；缺省为当前 HEAD */
  start?: string
  /** 创建后是否立即切换（dirty 工作区会被拒绝，语义同 switchBranch） */
  checkout?: boolean
}

export class BranchOps {
  private executor: GitExecutor

  constructor(executor: GitExecutor) {
    this.executor = executor
  }

  /**
   * 校验分支名是否合法（`check-ref-format --branch`）。
   * 额外拦 `-` 开头：它会被 git 当成选项解析，`--branch` 也挡不住。
   */
  async validateBranchName(projectPath: string, name: string): Promise<void> {
    const branch = name.trim()
    if (!branch) throw new Error("分支名不能为空")
    if (branch.startsWith("-")) throw new Error(`分支名不合法：${branch}`)
    try {
      await this.executor.execGit(projectPath, ["check-ref-format", "--branch", branch])
    } catch {
      throw new Error(`分支名不合法：${branch}`)
    }
  }

  /** 本地分支是否已存在（`rev-parse --verify` 失败即不存在） */
  async branchExists(projectPath: string, name: string): Promise<boolean> {
    try {
      await this.executor.execGit(projectPath, ["rev-parse", "--verify", `refs/heads/${name}`])
      return true
    } catch {
      return false
    }
  }

  /**
   * 新建分支。
   *
   * - `checkout=false`：`git branch <name> [start]`
   * - `checkout=true`：`git checkout -b <name> [start]`，工作区有变更时拒绝
   *   （不做 stash 自动收尾：切分支失败后被塞进 stash 的改动用户很难自己找回来）
   */
  async createBranch(projectPath: string, name: string, opts?: CreateBranchOptions): Promise<string> {
    const branch = name.trim()
    await this.validateBranchName(projectPath, branch)
    if (await this.branchExists(projectPath, branch)) {
      throw new Error(`分支 ${branch} 已存在`)
    }
    const start = opts?.start?.trim() || ""
    if (start) await this.assertStartPoint(projectPath, start)
    if (opts?.checkout) await this.assertCleanWorktree(projectPath)
    const args = opts?.checkout
      ? ["checkout", "-b", branch, ...(start ? [start] : [])]
      : ["branch", "--", branch, ...(start ? [start] : [])]
    return await this.executor.execGit(projectPath, args)
  }

  /**
   * 重命名分支（`git branch -m` 同时覆盖当前分支与非当前分支）。
   * detached HEAD 下拒绝：没有「当前分支」可重命名，语义容易误解。
   */
  async renameBranch(projectPath: string, oldName: string, newName: string): Promise<void> {
    const target = newName.trim()
    await this.validateBranchName(projectPath, target)
    if (target === oldName) return
    const current = await this.executor.getCurrentBranch(projectPath)
    if (!current) throw new Error("当前处于 detached HEAD，无法重命名分支")
    if (await this.branchExists(projectPath, target)) {
      throw new Error(`分支 ${target} 已存在`)
    }
    await this.executor.execGit(projectPath, ["branch", "-m", "--", oldName, target])
  }

  /**
   * 设置上游分支（`git branch --set-upstream-to=<remote>/<branch>`）。
   *
   * 远程跟踪 ref 必须已存在：没 fetch 过时直接报「请先 fetch 或 push -u」，
   * 比 git 的 `unknown revision` 更可操作。
   */
  async setBranchUpstream(
    projectPath: string,
    branch: string,
    remote: string,
    remoteBranch?: string,
  ): Promise<void> {
    const local = branch.trim()
    const remoteName = remote.trim()
    if (!local) throw new Error("分支名不能为空")
    if (!remoteName) throw new Error("远程名不能为空")
    const upstream = `${remoteName}/${(remoteBranch ?? local).trim() || local}`
    const current = await this.executor.getCurrentBranch(projectPath)
    if (!current) throw new Error("当前处于 detached HEAD，无法设置上游分支")
    try {
      await this.executor.execGit(projectPath, ["rev-parse", "--verify", `refs/remotes/${upstream}`])
    } catch {
      throw new Error(`远程分支 ${upstream} 不存在，请先 fetch 或直接 push -u`)
    }
    await this.executor.execGit(projectPath, ["branch", `--set-upstream-to=${upstream}`, "--", local])
  }

  /** 起始点必须是可解析的提交（分支 / Tag / sha 都行，但 Tag 必须指向提交） */
  private async assertStartPoint(projectPath: string, start: string): Promise<void> {
    try {
      await this.executor.execGit(projectPath, ["rev-parse", "--verify", `${start}^{commit}`])
    } catch {
      throw new Error(`起始点不存在：${start}`)
    }
  }

  /** 切分支前的工作区守卫（一次 `status --porcelain`，与 switchBranch 同口径的提示） */
  private async assertCleanWorktree(projectPath: string): Promise<void> {
    const raw = await this.executor.execGit(projectPath, ["status", "--porcelain"])
    const count = raw.split("\n").filter((line) => line.trim()).length
    if (count > 0) {
      throw new Error(`工作区有 ${count} 个未提交的变更，请先提交或暂存`)
    }
  }
}
