// 仓库链接视图的公共行类型（链接、远程与合并行共用，不依赖任何 UI 组件）

/** 列表行：key 为唯一标识（平台 key / remote 名），name 为显示名，icon 可选 */
export interface RemoteRowItem {
  key: string
  name: string
  url: string
  icon?: string
}
