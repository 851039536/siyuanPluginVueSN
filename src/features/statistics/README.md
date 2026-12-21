# 数据统计

显示思源笔记的使用数据统计分析。提供总笔记数、总字数、总块数、总附件数、今日新增/修改文档数、每日字数统计（支持 7/15/30/90/180/365 天周期）、每月字数统计、热门标签统计，以及按指定日期的笔记本累计排行等，支持定时自动刷新（间隔可配置：1 分钟 ~ 6 小时，默认关闭）。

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

每日排行不新增存储：每次查询由当前内容块即时计算，不写入快照。

- 历史快照写入时按 `YYYY-MM-DD` 合法性过滤并裁剪到最近 730 天（含今天与最旧边界），非法日期键直接丢弃
- `statistics-settings` 读写在 `types/storage.ts` 内经 `normalizeStatisticsSettings` 归一化：只接受布尔开关与下拉白名单内的间隔（1/5/10/30/60/120/360 分钟），损坏数据回退默认值
- `saveHistory` / `saveSettings` 写盘失败时抛错，由 `useHistoryData` 与面板调用处捕获并记录日志；今日快照写盘失败时面板顶部显示警告提示，下次保存成功后自动消失
- 删除文档记录依赖内核数据历史，查询失败不再退化为空列表：文档变化区块保留新增/修改列表并显示「删除记录加载失败」提示

## 每日累计排行

- 「每日排行」页选择连续日期（起止当天均计入、不可选未来、单次最多 31 天）后，可切换查看范围内每一天的完整排行榜；不截取 Top N。
- 排行对象为当前可用（未归档）笔记本，以当前名称展示；可在「字数」「文件数」两个排行指标间切换，两套完整榜单分别按所选指标累计值降序排序、同分并列名次并跳号，同分项按笔记本 ID 固定顺序。所选指标累计值大于 0 才上榜，列表使用不随名次变化的稳定配色，并同时展示两项数值。
- 字数为 `type='p'` 且 `length > 0` 的正文段落 `length` 之和，与写作活跃度口径一致；文件数为 `type='d'` 的文档块数量。查询把开始日前全部记录合并为基准桶，再按范围内每日创建桶分别滚动累加两类指标。
- **这是按创建日期回算的估算值，不是历史快照**：思源 `blocks` 只保存当前状态，补写会按当前字数回算到创建日，已删除内容或文件无法恢复，迁移内容按当前位置归属；同一天重复查询也可能随编辑、删除变化。界面常驻说明此限制。
- 未激活时懒加载；激活后响应顶部全局刷新。加载失败显示错误与重试，不当作空榜；过期请求不会覆盖新范围的结果。

刷新入口统一为 `composables/useRefreshCoordinator.ts` 的 `refreshAllStatistics()`：核心统计 → 历史快照 → 广播自加载 Tab，面板手动刷新、启动预载与定时刷新共用同一路径。`loading` 由 `withStatisticsLoading` 按引用计数维护，全量刷新与切换时段的刷新重叠时不会被先结束的一方提前关闭。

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
│   ├── DailyRanking/               # 每日排行 Tab（范围、每日完整榜、按需懒加载）
│   ├── trend/index.vue             # 趋势 Tab 入口（趋势图 + 预测）
│   ├── NotebookDistribution/index.vue # 分布 Tab 入口（自包含懒加载 + hover 联动）
│   ├── report/index.vue            # 报告 Tab 入口
│   └── milestones/index.vue        # 里程碑 Tab 入口
├── composables/                    # 共享逻辑（useStatistics/useHistoryData/useNotebookStats/useMilestoneStorage/useNotebookHover）
├── queries/                        # SQL 查询层（docChangeStats/heatmapStats/notebookStats/dailyRankingStats/reportStats 等）
├── styles/                         # SCSS（index.scss 仅 Token/mixin，零 CSS；panel.scss 根面板；utilities.scss 跨组件工具类；其余为组件独立文件）
├── types/                          # 类型定义 + 存储 + 里程碑规则
└── utils/                          # 纯工具函数（milestones/achievements 等）
    ├── history.ts                  # 历史快照纯计算：保留期裁剪、环比百分比、累计量增量
    ├── history.spec.ts             # 上述函数的边界单测（730 天边界、非法键、环比分支）
    ├── dailyRanking.ts             # 日期范围校验、创建口径累计与并列名次
    └── dailyRanking.spec.ts        # 跨月/跨年/闰日、完整榜单与并列名次单测
```

### 组件组织规范（功能专属文件夹）

- 每个 Tab 对应 `components/` 下语义化文件夹，入口统一为 `index.vue`（符合 AGENTS_ARCH.md「功能专属文件夹」规则）；
- 主面板 `index.vue` 只负责 Tab 栏、核心数据持有（`useStatistics`/`useHistoryData`）与刷新编排，各 Tab 编排逻辑下放至入口容器；
- 被 ≥2 个视图复用的组件归入 `common/`；
- 分布 Tab 数据懒加载（首次切换激活时加载）、hover 联动均自包含于 `NotebookDistribution/index.vue`。

## 平台支持

移动端可用（思源移动 App 的「插件停靠栏」入口）。窄屏适配：头部换行、统计卡两列、历史表格横向滚动、
悬停才显形的存储路径/刷新间隔控件改为常驻并可点；图表依赖 chart.js 的容器自适应，Dock 打开后随宽度重排。
