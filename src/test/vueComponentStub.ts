// 测试专用 `.vue` 桩（只在 vitest.config.ts 的 resolve.alias 里生效，不进打包产物）
//
// 为什么需要：本仓单测刻意不加载 `@vitejs/plugin-vue`（无组件渲染测试，见 vitest.config.ts
// 顶部说明），但业务模块里有对 SFC 的**值**导入 —— 例如 GitPushManager 为 Dock 挂载而
// `import GitPushPanel from "./index.vue"`。Node 环境无法解析 SFC，故把 `.vue` 一律映射到本文件，
// 让 manager 级逻辑用例能加载；组件本身在单测里从不渲染，空对象足够。
//
// 生产构建不受影响：vite.config.ts 里没有这条别名，SFC 仍由真实的 vue 插件编译。
export default {}
