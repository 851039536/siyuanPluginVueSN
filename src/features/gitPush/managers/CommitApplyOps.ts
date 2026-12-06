// gitPush 提交级操作（F15）：拣选（cherry-pick）与还原（revert）。
//
// 分工口径与 MergeOps 一致：这里只做参数校验与命令编排，写锁由门面统一包；
// 冲突后的按块解决 / 中止沿用既有 ConflictResolveDialog 与 RepoOps.abortConflictOperation，
// 继续收口走 RepoOps.continueConflictOperation。
//
// 为什么拒绝 merge 提交：两者都需要 `-m <主线>` 指明以哪一侧为基准，
// 让用户在没有上下文的情况下选主线风险太高，先只支持普通提交，给出明确提示。
import type { RepoOps } from "./RepoOps"
import type { GitExecutor } from "./GitExecutor"

/** 拣选 / 还原的结果（conflicts 非空表示进入了冲突态，需要解决后继续） */
export interface CommitApplyResult {
  applied: boolean
  conflicts: string[]
}

export class CommitApplyOps {
  private executor: GitExecutor
  private repoOps: RepoOps

  constructor(executor: GitExecutor, repoOps: RepoOps) {
    this.executor = executor
    this.repoOps = repoOps
  }

  /** 把指定提交拣选到当前分支（`-x` 在提交信息里记录来源 hash） */
  async cherryPick(projectPath: string, hash: string): Promise<CommitApplyResult> {
    const commit = await this.prepare(projectPath, hash)
    try {
      await this.executor.execGit(projectPath, ["cherry-pick", "-x", commit])
      return { applied: true, conflicts: [] }
    } catch (e) {
      return this.settleFailure(projectPath, e)
    }
  }

  /** 还原指定提交（生成一条反向提交；`--no-edit` 保留原提交信息） */
  async revert(projectPath: string, hash: string): Promise<CommitApplyResult> {
    const commit = await this.prepare(projectPath, hash)
    try {
      await this.executor.execGit(projectPath, ["revert", "--no-edit", commit])
      return { applied: true, conflicts: [] }
    } catch (e) {
      return this.settleFailure(projectPath, e)
    }
  }

  /** 共用前置校验：提交存在、非 merge、工作区干净、没有进行中的冲突操作 */
  private async prepare(projectPath: string, hash: string): Promise<string> {
    const commit = hash.trim()
    if (!commit) throw new Error("提交 hash 不能为空")
    try {
      await this.executor.execGit(projectPath, ["rev-parse", "--verify", `${commit}^{commit}`])
    } catch {
      throw new Error(`提交不存在：${commit}`)
    }
    const parents = (await this.executor.execGit(projectPath, ["rev-list", "--parents", "-n", "1", commit]))
      .trim()
      .split(/\s+/)
      .filter(Boolean)
    if (parents.length > 2) throw new Error("合并提交需要指定主线（-m 1），当前版本暂不支持")

    const type = await this.repoOps.getConflictOpType(projectPath)
    if (type !== "none") throw new Error("已有进行中的合并/拣选/回滚操作，请先完成或中止")
    const dirty = (await this.executor.execGit(projectPath, ["status", "--porcelain"]))
      .split("\n")
      .filter((line) => line.trim()).length
    if (dirty > 0) throw new Error(`工作区有 ${dirty} 个未提交的变更，请先提交或暂存`)
    return commit
  }

  /**
   * 失败后判断是否进入了冲突态：
   * 有 CHERRY_PICK_HEAD / REVERT_HEAD 就把冲突文件回传；否则原样抛出（如空拣选、钩子失败）。
   */
  private async settleFailure(projectPath: string, error: unknown): Promise<CommitApplyResult> {
    const type = await this.repoOps.getConflictOpType(projectPath)
    if (type === "cherry-pick" || type === "revert") {
      const conflicts = await this.repoOps.getConflictFiles(projectPath)
      return { applied: false, conflicts: conflicts.map((file) => file.path) }
    }
    throw error
  }
}
