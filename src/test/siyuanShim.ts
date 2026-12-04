// 测试专用 `siyuan` 垫片（只在 vitest.config.ts 的 resolve.alias 里生效，不进打包产物）
//
// 为什么需要：`siyuan` 是**只发布类型**的包（package.json 的 exports 只有 types 条件），
// Node 测试环境解析不到任何运行时入口；而业务模块里存在对它的值导入（例如
// GitPushManager 的 openTab/openWindow、各 composable 的 showMessage）。思源宿主在真实运行时
// 注入这些能力，单测里没有宿主，故用本文件顶替。
//
// 注意：本文件**不改变**生产构建 —— vite.config.ts 仍把 `siyuan` 当外部依赖交给宿主。
// 与桌面端 `host/siyuanShim.ts` 是同一思路（桌面端脱离了宿主，必须常驻垫片；这边只在测试期用）。
//
// 这里给的是「无副作用空实现」而不是抛错：manager 级用例驱动的是索引失效语义，
// 不会真的弹通知或开页签；若将来有用例走到这些能力，空实现也只会静默，不会让断言失真。

/** 通知类型（与宿主 API 对齐） */
export type TMessageType = "" | "info" | "error"

/** 宿主注入的插件实例（测试里只需满足结构） */
export interface Plugin {
  loadData: (key: string) => Promise<unknown>
  saveData: (key: string, value: unknown) => Promise<boolean>
}

/** 运行前端类型（测试环境按桌面浏览器处理） */
export function getFrontend(): "desktop" | "mobile" | "browser-desktop" | "browser-mobile" {
  return "browser-desktop"
}

/** 打开页签（测试空实现） */
export function openTab(_options: unknown): void {}

/** 打开独立窗口（测试空实现） */
export function openWindow(_options: unknown): void {}

/** 新增页签（测试空实现） */
export function addTab(_options: unknown): void {}

/** 弹出通知（测试空实现） */
export function showMessage(_message: string, _timeout = 3000, _type: TMessageType = "info"): void {}

/** 取全部编辑器实例（测试无编辑器，返回空数组） */
export function getAllEditor(): unknown[] {
  return []
}

/** 取当前活动编辑器（测试无编辑器，返回空值） */
export function getActiveEditor(): unknown {
  return undefined
}
