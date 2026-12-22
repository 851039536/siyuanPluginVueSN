// Gitea 站点换址后的项目更新计划与执行结果（扫描与执行分离，用户确认后才会写入）

/** 项目手动保存的 Gitea 仓库链接变更 */
export interface GiteaSiteLinkChange {
  from: string
  to: string
}

/** 项目关联的 git remote 地址变更 */
export interface GiteaSiteRemoteChange {
  name: string
  from: string
  to: string
}

/** 单个项目需要迁移的地址 */
export interface GiteaSiteProjectUpdate {
  projectId: string
  projectName: string
  path: string
  link?: GiteaSiteLinkChange
  remotes: GiteaSiteRemoteChange[]
}

/** 无法读取远程的项目（链接仍可迁移，远程部分无法检查） */
export interface GiteaSiteUnreadableProject {
  projectId: string
  projectName: string
}

/** 只读扫描结果：确认前不改任何项目或 git remote */
export interface GiteaSiteUpdatePlan {
  oldSiteUrl: string
  newSiteUrl: string
  items: GiteaSiteProjectUpdate[]
  unreadable: GiteaSiteUnreadableProject[]
}

/** 单项失败原因（项目名用于界面汇总，不包含 URL 凭据） */
export interface GiteaSiteUpdateFailure {
  projectId: string
  projectName: string
  message: string
}

/** 用户确认后的执行结果；skipped 表示扫描后地址已被手动改掉/项目路径变化 */
export interface GiteaSiteUpdateResult {
  updatedProjectIds: string[]
  updatedLinks: number
  updatedRemotes: number
  skipped: number
  failed: GiteaSiteUpdateFailure[]
}
