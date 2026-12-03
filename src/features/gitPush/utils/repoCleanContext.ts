// 仓库清理「当前项目」解析（纯函数，无响应式依赖）
//
// 背景：仓库清理视图原本只认自己持久化的 projectId，导致「在列表里展开项目 A → 切到仓库清理」
// 时看到的还是上次的 B；反过来在本视图切了项目，全局也没有任何地方知道。
// 这里把选中规则收敛成一个纯函数：跨视图上下文优先，其次持久化偏好，最后回退首个项目。
import type { GitProject } from "../types/storage"

/**
 * 选择仓库清理视图应展示的项目。
 *
 * 优先级：上下文项目（列表里正在展开 / 从统计跳转的项目）→ 上次持久化的项目 → 项目列表首个。
 * 前两级都可能指向已删除或不在当前筛选里的项目（删除项目、导入配置、切分类），故都要先校验存在性，
 * 避免把空串/悬空 id 传给后续 git 调用。
 *
 * @param projects 当前项目列表（空数组表示无项目，返回空串）
 * @param prefId 上次持久化的项目 id（空串 = 未选过）
 * @param contextId 跨视图上下文项目 id（空串 = 无上下文）
 */
export function resolveRepoCleanProjectId(
  projects: Pick<GitProject, "id">[],
  prefId: string,
  contextId: string,
): string {
  const ids = new Set(projects.map((p) => p.id))
  if (contextId && ids.has(contextId)) return contextId
  if (prefId && ids.has(prefId)) return prefId
  return projects[0]?.id ?? ""
}
