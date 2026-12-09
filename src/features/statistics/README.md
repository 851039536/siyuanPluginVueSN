# 数据统计

显示思源笔记的使用数据统计分析。提供总笔记数、总字数、总块数、总附件数、今日新增/修改文档数、每日字数统计（支持 7/15/30/90/180/365 天周期）、每月字数统计、热门标签统计等，支持定时自动刷新（间隔可配置：1 分钟 ~ 6 小时，默认关闭）。

刷新入口统一为 `composables/useRefreshCoordinator.ts` 的 `refreshAllStatistics()`：核心统计 → 历史快照 → 广播自加载 Tab，面板手动刷新、启动预载与定时刷新共用同一路径。

## 存储

| 键 | 内容 | 增长性 / 清理 |
|----|------|--------------|
| `statistics-history` | 每日快照（累计笔记/字数/块数 + 当日新增修改 + 日内 OHLC 采样） | 整份 JSON 重写；保留最近 730 天（2 年），写入时按日期裁剪 |
| `statistics-settings` | 自动刷新开关与间隔（分钟） | 小对象整体读写 |
| `milestone-rules` | 里程碑自定义阈值（按类型） | 小对象整体读写 |
| `milestone-custom-achievements` | 自定义成就列表 | 用户主动增删 |
| `milestone-level-config` | 等级曲线乘数与各稀有度成就点 | 小对象整体读写；加载时归一化（曲线乘数 ≥ 1） |

全部为 `PluginStorage` JSON 槽，已登记于 `src/config/storage/jsonSlots.ts`。插件卸载时 `core.destroy()` 会重置模块级单例状态（统计快照、历史状态、里程碑绑定）。

## 目录结构

```
src/features/statistics/
├── index.ts                        # 功能注册入口（registerStatistics）
├── index.vue                       # Dock 主面板：Tab 栏 + 数据持有 + 刷新编排（编排中心）
├── components/
│   ├── common/                     # 复用组件（面板级常驻）
│   │   └── StatisticsHeader.vue    # 顶部操作栏
│   ├── overview/index.vue          # 概览 Tab 入口（核心指标卡/文档变化/视图模式/图表）
│   ├── heatmap/index.vue           # 热力图 Tab 入口（内部自加载笔记本列表）
│   ├── NotebookActivity/index.vue  # 活跃度 Tab 入口
│   ├── trend/index.vue             # 趋势 Tab 入口（趋势图 + 预测）
│   ├── NotebookDistribution/index.vue # 分布 Tab 入口（自包含懒加载 + hover 联动）
│   ├── report/index.vue            # 报告 Tab 入口
│   └── milestones/index.vue        # 里程碑 Tab 入口
├── composables/                    # 共享逻辑（useStatistics/useHistoryData/useNotebookStats/useMilestoneStorage/useNotebookHover）
├── queries/                        # SQL 查询层（docChangeStats/heatmapStats/notebookStats/reportStats）
├── styles/                         # SCSS（index.scss 仅 Token/mixin，零 CSS；panel.scss 根面板；utilities.scss 跨组件工具类；其余为组件独立文件）
├── types/                          # 类型定义 + 存储 + 里程碑规则
└── utils/                          # 纯工具函数（milestones/achievements 等）
```

### 组件组织规范（功能专属文件夹）

- 每个 Tab 对应 `components/` 下语义化文件夹，入口统一为 `index.vue`（符合 AGENTS_ARCH.md「功能专属文件夹」规则）；
- 主面板 `index.vue` 只负责 Tab 栏、核心数据持有（`useStatistics`/`useHistoryData`）与刷新编排，各 Tab 编排逻辑下放至入口容器；
- 被 ≥2 个视图复用的组件归入 `common/`；
- 分布 Tab 数据懒加载（首次切换激活时加载）、hover 联动均自包含于 `NotebookDistribution/index.vue`。

## 平台支持

移动端可用（思源移动 App 的「插件停靠栏」入口）。窄屏适配：头部换行、统计卡两列、历史表格横向滚动、
悬停才显形的存储路径/刷新间隔控件改为常驻并可点；图表依赖 chart.js 的容器自适应，Dock 打开后随宽度重排。
