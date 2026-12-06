// gitPush 本地合并（F4）：预览 / 开始 / 继续。
//
// 分工口径：
//   · 只负责「参数校验 + 命令编排」，写锁由门面统一包；
//   · 冲突解决、按块选边、中止合并沿用既有实现（ConflictResolveDialog / RepoOps.abortMerge），
//     这里只在开始合并后把冲突文件列表回传给 UI。
//
// 为什么预览用 `merge-tree --write-tree`：它在**不改动任何 ref/index/工作区**的前提下算出合并结果，
// 并把冲突路径直接列出来；旧版 git 没有该选项时降级为「无预览」，不阻断合并本身。
import type { GitExecutor } from "./GitExecutor"

/** 合并预览结果 */
export interface MergePreview {
  /** 当前 git 是否支持 `merge-tree --write-tree`（false = 旧版本，只能直接合并） */
  supported: boolean
  /** 预测会冲突的路径（空数组 = 可干净合并） */
  conflicts: string[]
}

/** 开始合并的结果 */
export interface MergeStartResult {
  /** 是否干净完成（false = 产生冲突，需要解决后走 continueMerge） */
  merged: boolean
  /** 冲突路径（merged=true 时为空） */
  conflicts: string[]
}

export class MergeOps {
  private executor: GitExecutor

  constructor(executor: GitExecutor) {
    this.executor = executor
  }

  /**
   * 预览把 `ref` 合并进当前分支的结果（只读，不改工作区）。
   *
   * `merge-tree --write-tree --name-only` 的输出：第一行是结果 tree oid；
   * 有冲突时随后是冲突路径（每行一个）。退出码 1 表示存在冲突，故用 allowExitCodes 收下 stdout。
   */
  async previewMerge(projectPath: string, ref: string): Promise<MergePreview> {
    await this.assertCommitRef(projectPath, ref)
    const head = (await this.executor.execGit(projectPath, ["rev-parse", "HEAD"])).trim()
    let raw = ""
    try {
      raw = await this.executor.execGit(
        projectPath,
        ["merge-tree", "--write-tree", "--name-only", head, ref],
        undefined,
        undefined,
        undefined,
        { allowExitCodes: [1] },
      )
    } catch {
      // 旧版 git（< 2.38）不认识 --write-tree，或历史不相关：预览不可用，交给 startMerge 报具体原因
      return { supported: false, conflicts: [] }
    }
    const conflicts = raw.split("\n")
      .slice(1)
      .map((line) => line.trim())
      .filter(Boolean)
    return { supported: true, conflicts }
  }

  /**
   * 把 `ref` 合并进当前分支（`--no-ff`，总是产生合并提交，便于撤销与回溯）。
   *
   * 前置守卫：
   *   · 已有进行中的合并 → 拒绝（避免叠加两个 MERGE_HEAD）；
   *   · 无共同祖先 → 拒绝（git 会要求 --allow-unrelated-histories，这里不暴露该选项）；
   *   · 工作区不干净（含未跟踪文件）→ 拒绝：合并会覆盖/夹带这些改动，且失败后难以还原。
   * 冲突不是错误：返回 `merged:false` + 冲突路径，由 UI 引导解决后继续。
   */
  async mergeBranch(projectPath: string, ref: string, message?: string): Promise<MergeStartResult> {
    await this.assertCommitRef(projectPath, ref)
    await this.assertNoMergeInProgress(projectPath)
    await this.assertCommonAncestor(projectPath, ref)
    await this.assertCleanWorktree(projectPath)
    const text = message?.trim() ?? ""
    const args = ["merge", "--no-ff", ...(text ? ["-m", text] : ["--no-edit"]), ref]
    try {
      await this.executor.execGit(projectPath, args)
      return { merged: true, conflicts: [] }
    } catch (e) {
      // 失败后先看是否进入了冲突态：是则把冲突文件回传，不是则原样抛出
      if (await this.hasMergeHead(projectPath)) {
        return { merged: false, conflicts: await this.listConflicts(projectPath) }
      }
      throw e
    }
  }

  /**
   * 冲突全部解决后完成合并提交（`--no-edit` 用 MERGE_MSG，或按调用方消息走 stdin）。
   * 仍有未解决文件时拒绝 —— 与 git 的报错相比，这里能给出中文数量。
   */
  async continueMerge(projectPath: string, message?: string): Promise<string> {
    if (!(await this.hasMergeHead(projectPath))) {
      throw new Error("当前没有进行中的合并")
    }
    const conflicts = await this.listConflicts(projectPath)
    if (conflicts.length > 0) {
      throw new Error(`还有 ${conflicts.length} 个文件未解决冲突，请先标记已解决`)
    }
    const text = message?.trim() ?? ""
    if (!text) {
      return await this.executor.execGit(projectPath, ["commit", "--no-edit"])
    }
    const out = await this.executor.execGitStreaming(
      projectPath,
      ["commit", "-F", "-"],
      text,
      { timeoutMs: 60_000 },
    )
    return out.toString("utf8")
  }

  /** 起始 ref 必须是可解析的提交（分支 / Tag / sha 都行） */
  private async assertCommitRef(projectPath: string, ref: string): Promise<void> {
    const target = ref.trim()
    if (!target) throw new Error("合并目标不能为空")
    try {
      await this.executor.execGit(projectPath, ["rev-parse", "--verify", `${target}^{commit}`])
    } catch {
      throw new Error(`合并目标不存在：${target}`)
    }
  }

  /** MERGE_HEAD 存在即处于合并中（用 rev-parse 读标记，避免依赖 .git 的实际路径） */
  private async hasMergeHead(projectPath: string): Promise<boolean> {
    try {
      await this.executor.execGit(projectPath, ["rev-parse", "--verify", "MERGE_HEAD"])
      return true
    } catch {
      return false
    }
  }

  private async assertNoMergeInProgress(projectPath: string): Promise<void> {
    if (await this.hasMergeHead(projectPath)) {
      throw new Error("已有进行中的合并，请先完成或中止")
    }
  }

  private async assertCommonAncestor(projectPath: string, ref: string): Promise<void> {
    try {
      await this.executor.execGit(projectPath, ["merge-base", ref, "HEAD"])
    } catch {
      throw new Error(`与 ${ref} 没有共同祖先，无法合并`)
    }
  }

  /** 工作区守卫：未跟踪文件同样拒绝（合并可能直接覆盖同名新文件） */
  private async assertCleanWorktree(projectPath: string): Promise<void> {
    const raw = await this.executor.execGit(projectPath, ["status", "--porcelain"])
    const count = raw.split("\n").filter((line) => line.trim()).length
    if (count > 0) {
      throw new Error(`工作区有 ${count} 个未提交的变更，请先提交或暂存`)
    }
  }

  /** 未解决的冲突路径（`--diff-filter=U` 与 git 的 unmerged 口径一致） */
  private async listConflicts(projectPath: string): Promise<string[]> {
    const raw = await this.executor.execGit(projectPath, ["diff", "--name-only", "--diff-filter=U"])
    return raw.split("\n").map((line) => line.trim()).filter(Boolean)
  }
}
