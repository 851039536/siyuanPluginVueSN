// 列表首屏启动顺序：展示偏好必须先于项目数据恢复，避免卡片按临时默认布局挂载

export interface ListStartupSteps {
  /** 恢复会改变首屏呈现的偏好（布局、密度、归档显示、暂停状态） */
  loadPreferences: () => Promise<void>
  /** 拉取项目数据；完成后项目列表才第一次变为非空 */
  loadProjects: () => Promise<void>
  /** 偏好与项目均已尝试恢复后放行列表渲染（失败也要放行，避免永久停在加载态） */
  markReady: () => void
}

export async function initializeListStartup(steps: ListStartupSteps): Promise<void> {
  try {
    await steps.loadPreferences()
    await steps.loadProjects()
  } finally {
    steps.markReady()
  }
}
