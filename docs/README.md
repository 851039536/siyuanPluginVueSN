# docs 索引

本目录的文档分三类，**状态决定位置**：

| 目录 | 放什么 | 判据 |
|---|---|---|
| `docs/参考/` | **长期技术参考**：API 用法、组件用法、规范、设计参考 | 内容与当前代码一致、仍被引用；会随代码更新 |
| `docs/` 根 | **未完成的计划 / 待办** | 有明确未做项，做完即归档；清单见下方「活跃文档」 |
| `docs/completed/` | **已归档**：审查报告、已失效的实现文档、已作废方向 | 结论已执行完 / 描述的实现已被重构替代；不再更新 |

> 与规则分片的关系：根目录的 `AGENTS.md` / `AGENTS_API.md` / `AGENTS_STYLE.md` / `AGENTS_ARCH.md` /
> `AGENTS_BUILD.md` / `AGENTS_I18N.md` 是**长期规则**，不适用本索引的归档规则，原地维护。
> 功能模块的 `src/features/*/README.md` 同样原地维护，不迁入 docs。

**当前 `docs/` 根下的活跃文档**：

| 文件 | 主题 | 状态 |
|---|---|---|
| [doc-analysis-capability-review.md](doc-analysis-capability-review.md) | 文档分析能力审查：UI 可展示内容、文档/资源文件操作候选、冗余与闭合问题（对照思源 v3.9.0；先修指标语义、发布内容和查询口径，再扩展） | 部分实施（2026-12-15） |
| [resourceManager-feature-expansion-plan.md](resourceManager-feature-expansion-plan.md) | 资源管理功能扩展路线图：对照 famotime/siyuan-assets-manager 源码，按简单→复杂列出入口/设置、引用追踪、回滚、去重、图片编辑等阶段与验收 | 未实施（2026-12-05） |
| [webdav-client-plan.md](webdav-client-plan.md) | WebDAV 客户端功能实现计划：RaiDrive 界面能力对照、协议支持矩阵、数据结构、M1–M6 实施步骤与验证方案 | 未实施（2026-12-05） |
| [namidsh-siyuan-extension-plan.md](namidsh-siyuan-extension-plan.md) | NamiDSH × 思源笔记扩展计划：上下文服务、块级读写工具、审批/撤销、宿主适配与 P0–P2 路线图 | 未实施（2026-12-04） |
| [ai-content-generator-agent-write-plan.md](ai-content-generator-agent-write-plan.md) | AI 信息生成 × 思源智能体：写入确认/快照/撤回/循环守卫（M1），上下文检索/反链/受控抓取/引用（M2），会话落盘/预算压缩/历史会话/工作区指令（M3） | M1–M3 已实施（2026-12-14）；M4 暂缓 |
| [ai-content-generator-refactor-plan.md](ai-content-generator-refactor-plan.md) | AI 信息生成面板重构与瘦身：排版/控件审计、功能处置（删除审核/双模式/对话历史/插入子文档等）、目标信息架构、P1–P3 改造清单与验收 | 已实施（2026-12-15）：P1–P3 完成 |
| [everything-search-standalone-plan.md](everything-search-standalone-plan.md) | Everything 搜索去外置程序化：可行性评估与实施计划（内置引擎 + 可选 Everything） | 未实施（2026-12-03） |
| [s3Backup-multipart-parallel-upload-plan.md](s3Backup-multipart-parallel-upload-plan.md) | S3 备份分片并行上传：可行性审查与实施方案（默认并发 3、可调 1–6、并发=1 回退串行） | 未实施（2026-12-03） |
| [s3Backup-native-sync-check-performance-plan.md](s3Backup-native-sync-check-performance-plan.md) | 思源同步 S3 检查加速与状态栏实时化：问题诊断与分阶段实施方案（云端超时/缓存、本地结论先出、3B） | 未实施（2026-12-03） |
| [superPanel-ai-integration-plan.md](superPanel-ai-integration-plan.md) | 超级面板 AI 信息生成接入：现状梳理、官方 v3.8.12 能力对照、P0/P1/P2 方案与实施记录 | P0、P1-1/4/6、P2-4 已实施（2026-12-04）；P1-2/3/5、P2-1/2/3 待运行时核实 |

## 一、参考文档（`docs/参考/`，10 份）

| 文件 | 主题 | 被谁引用 |
|---|---|---|
| [ai-api-usage.md](参考/ai-api-usage.md) | **唯一** AI 调用参考：`aiApi.ts` 入口、标准/流式/思考模式/RAG/多轮 history/重试、配置适配层、调用方清单 | `AGENTS.md`、`AGENTS_API.md`（共 8 处），强制规则要求新 AI 功能必须遵循 |
| [token-shorthand.md](参考/token-shorthand.md) | SCSS 设计 Token **短名体系**（`$s-*`/`$r-*`/`$t-*`…）与旧长名完整映射表 | `src/components/kit/variables.scss` 文件头；迁移旧名的唯一依据 |
| [mobile-ui-density.md](参考/mobile-ui-density.md) | 移动端密度与触摸目标：GitHub/Primer 依据、桌面→移动数值表、伪元素命中区与断点约束 | `AGENTS_STYLE.md` § 移动端密度与触摸目标；`rssReader/README.md` |
| [思源笔记 API 使用.md](参考/思源笔记%20API%20使用.md) | 思源内核 API（公开/未公开）、请求响应约定、写入文件等用例 | 功能开发查内核接口时 |
| [floating-toolbar-development.md](参考/floating-toolbar-development.md) | 浮动工具栏模块架构（动态注册、功能项管理、`src/features/floatingToolbar/`） | — |
| [IconWrapper.README.md](参考/IconWrapper.README.md) | `IconWrapper` 图标组件用法（封装 `@iconify/vue`、样式与错误处理） | — |
| [斜杠命令说明.md](参考/斜杠命令说明.md) | 斜杠命令模块（`src/commands/`）与已支持命令清单 | — |
| [codex-ui-reference.html](参考/codex-ui-reference.html) | Codex UI 视觉参考页（静态 HTML，供截图/对照） | — |
| [persistence.md](参考/persistence.md) | 持久化规范：分层判据、槽位命名与生命周期、存储注册表、备份还原契约、旧库迁移（入口已移除）、新增槽位 checklist | `AGENTS.md` § 存储规范（强制） |
| [siyuan-theme-vars.md](参考/siyuan-theme-vars.md) | 思源主题 CSS 变量基准：三层来源（本地安装 / 运行时 / raw 上游）、快照结构、fallback 口径、重新采集命令 | `scripts/audit-scss.mjs` 的 `R3-theme-var-*` 规则；`AGENTS_STYLE.md` § 自动审计映射 |

## 二、归档文档（`docs/completed/`，24 份）

前 11 份为 2026-10-28 提交 `caec10a5`「chore(docs): 清理过期审查报告并归档参考文档至参考目录」删除的审查报告，
2026-11-01 从 git 历史恢复——**原因是代码/README 仍在引用它们**（引用点已改为指向本目录）；
其余为执行完成后按规则 2 归档的审查/计划文档（2026-11-05 起）。

| 文件 | 主题 | 引用点 |
|---|---|---|
| [gitPush-memory-cpu-review.md](completed/gitPush-memory-cpu-review.md) | gitPush 内存/CPU 专项审查（P0-3 轮询风暴等） | `gitPush/README.md` ×2 + 源码注释 6 处 |
| [super-panel-code-review.md](completed/super-panel-code-review.md) | 超级面板代码审查（P1-1 密钥丢失、P2-1 加密风暴等） | `superPanel` 组件注释 ×4 |
| [sqlite-persistence-review.md](completed/sqlite-persistence-review.md) | SQLite 持久化迁移与实测数据（**SQLite 已于 2026-11-14 移除**，仅作历史记录） | — |
| [plugin-persistence-audit.md](completed/plugin-persistence-audit.md) | 持久化审计（SQLite 迁移路线已作废；现行规则见 [persistence.md](参考/persistence.md)） | — |
| [everything-search-redundancy-review.md](completed/everything-search-redundancy-review.md) | everywhereSearch 冗余与安全整改 | `everythingSearch/README.md` |
| [component-preview-memory-diagnosis.md](completed/component-preview-memory-diagnosis.md) | 组件预览面板内存异常诊断 | `componentPreview/README.md` |
| [script-launcher-code-review.md](completed/script-launcher-code-review.md) | 脚本启动器代码审查 | — |
| [rss-reader-code-review.md](completed/rss-reader-code-review.md) | RSS 阅读器代码审查 | — |
| [bookmark-marker-component-audit.md](completed/bookmark-marker-component-audit.md) | 书签标记组件审计 | `bookmarkMarker/README.md` |
| [ai-content-generator-component-audit.md](completed/ai-content-generator-component-audit.md) | AI 内容生成组件审计（含验收清单） | `aiContentGenerator/README.md` |
| [ai-content-generator-skills-merge-review.md](completed/ai-content-generator-skills-merge-review.md) | AI 技能合并专项审查 | `aiContentGenerator/README.md` |
| [highlight-feature.md](completed/highlight-feature.md) | 双击高亮功能实现（**描述的实现已于 `7ac8100c` 并入 `generalSettings/components/HighlightSettings.vue`**） | — |
| [mobile-dock-compatibility-plan.md](completed/mobile-dock-compatibility-plan.md) | 侧边栏 Dock 移动端兼容计划与执行记录（P0–P3 已落地，P4 真机回归由用户执行） | 无源码引用；规则落在 `DESKTOP_ONLY_FEATURE_IDS`、`.vp-dock-panel` 与各功能 README「平台支持」 |
| [DOC-FIX-PLAN-2026-11-01.md](completed/DOC-FIX-PLAN-2026-11-01.md) | 文档缺陷修复（DOC-1 `AGENTS_STYLE.md` Token 短名迁移、DOC-2 注释路径、DOC-4 分片指引；DOC-3 明确不恢复） | `AGENTS.md` § 文档规范「Token 名真源」、[token-shorthand.md](参考/token-shorthand.md) |
| [持久化治理与统一数据管理面板.md](completed/持久化治理与统一数据管理面板.md) | 持久化治理实施记录（Phase 0–4 落地：规则文档、注册表与审计、基础设施修复、`storageManager` 面板；Phase 5 SQLite 迁移未执行，SQLite 已于 2026-11-14 移除） | `AGENTS.md` § 存储规范、[persistence.md](参考/persistence.md) |
| [gitPush-accordion-review.md](completed/gitPush-accordion-review.md) | gitPush 手风琴模式审查与实施记录（整行列表/键盘可达/变更徽章/草稿保留 + E1/E3/E4/E5/B6/B7） | 无源码引用；行为约定落在 `src/features/gitPush/README.md` 卡片布局条目 |
| [gitPush-detailed-mode-review.md](completed/gitPush-detailed-mode-review.md) | gitPush 详细模式审查与实施记录（网格几何/操作栏位置/分支折叠/刷新节流/页签高度/紧凑密度；E2/E3 等未做） | 无源码引用；行为约定落在 `src/features/gitPush/README.md` 卡片布局条目 |
| [gitPush-settings-ui-review.md](completed/gitPush-settings-ui-review.md) | gitPush 设置弹窗 UI 审查与实施记录（数字输入钳位缺陷、保存模型统一、常规五分区分组、控件与密度统一、888→231 行拆分） | 无源码引用；结构约定落在 `src/features/gitPush/README.md` 组件树 |
| [scss-review.md](completed/scss-review.md) | 全项目 SCSS 审查（思源 3.8.12 主题变量基准、P0/P1/P2、热点排行、分批计划） | 无源码引用；现行规则在 `AGENTS_STYLE.md` § 自动审计映射与 `scripts/audit-scss.mjs`（2026-11-28 归档） |
| [scss-refactor-log.md](completed/scss-refactor-log.md) | SCSS 三轮改动记录（逐批五段式：改了什么/为什么/风险/验证/回滚）+ 遗留清单 + 视觉回归清单 | 无源码引用；工具用法见 `AGENTS_BUILD.md` § 样式审计（2026-11-28 归档） |
| [elevation-assistant-code-review.md](completed/elevation-assistant-code-review.md) | 提权助手代码审查（P0/P1/P2、内存、重复类型、死代码）与“自动扫描程序”设计；Phase A–F 已落地（含程序扫描） | 无源码引用；行为约定落在 `src/features/elevationAssistant/README.md`（2026-11-28 归档） |
| [doc-analysis-review.md](completed/doc-analysis-review.md) | 文档分析 UI 重构建与三轮代码优化记录（清理冗余 / A1–A5 布局 / 结构拆分 / i18n 全量、共享控件、日志与异常对齐） | 无源码引用；布局与存储约定落在 `src/features/docAnalysis/README.md`（2026-11-28 归档） |
| [gitPush-divergence-resolution-plan.md](completed/gitPush-divergence-resolution-plan.md) | gitPush 分叉处置能力扩展：树等价合并、预检分类、推后逐端校验、双端模块回移植（4b 不做）与实施记录 | 行为约定落在 `src/features/gitPush/README.md` 的 `smartPullSingle` / `preflightPush` / `verifyRemoteHeads` 条目（2026-11-29 归档） |
| [superPanel-ai-stage0-verification.md](completed/superPanel-ai-stage0-verification.md) | Stage 0 运行时核实清单：8 项可执行检查、控制台命令、判定标准与决策映射（只读模板，未回填实测值） | 被 [superPanel-ai-integration-plan.md](superPanel-ai-integration-plan.md) §6 引用（2026-12-04 归档） |
| [ai-content-generator-namidsh-integration.md](completed/ai-content-generator-namidsh-integration.md) | AI 信息生成 × NamiDSH 完整集成：内核移植映射、只读工具、回退与验证记录（Phase 0–4 + 追加改动已落地） | `src/features/aiContentGenerator/README.md`、[namidsh-siyuan-extension-plan.md](namidsh-siyuan-extension-plan.md) §15（2026-12-04 归档） |

**源码注释里的旧路径**：`src/features/gitPush/*.ts|vue`（6 处）、`src/features/superPanel/*.vue`（4 处）等
仍写着 `docs/xxx-review.md`。这些是纯文本引用（不是可点链接），**本轮未改源码**；
需要查时按上表的文件名到 `docs/completed/` 下取。

## 三、未恢复台账（仍可从 git 取回）

同一批次删除、且**当前无任何引用**的 10 份，未恢复（避免重新堆积）。需要时用：
`git show caec10a5^:docs/<文件名> > docs/completed/<文件名>`

| 文件名 | 行数 | 推测主题 |
|---|---|---|
| `hardcode-audit.md` | 894 | 硬编码值全量审计（**能力已由 `scripts/audit-scss.mjs` 的 `R3-hardcoded-*` 规则承接，无需恢复**） |
| `shared-component-usage-audit.md` | 666 | 共享组件使用审计 |
| `s3-file-manager-redundancy-review.md` | 535 | S3 文件管理器冗余审查 |
| `disk-browser-redundancy-review.md` | 358 | 磁盘浏览器冗余审查 |
| `i18n-split-implementation.md` | 358 | i18n 拆分实施记录 |
| `resource-manager-redundancy-review.md` | 325 | 资源管理器冗余审查 |
| `s3-file-manager-fallback-audit.md` | 317 | S3 回退链路审计 |
| `gitPush-query-scheduling-review.md` | 270 | gitPush 查询调度审查 |
| `compile-time-type-assertion.md` | 257 | 编译期类型断言方案 |
| `codeblock-styles-conflict-review.md` | 144 | 代码块样式冲突审查 |

更早删除的四批（共 10 份，已被后续实现覆盖）：`8243bb7c`（2026-10-19，gitPush 分项审查 4 份 +
`shortcut-refactor-spec.md` + `statusBar-redundancy-review.md`）、`4fee391a`（2026-09-09，2 份）、
`a18c4794`（2026-05-27，`SETTINGS_GUIDE.md`）、`a4786fa0`（2026-05-26，`primevue的组件参考.md`）。
取回方式同上，把 `caec10a5^` 换成对应提交的父提交（`<sha>^`）。

## 四、文档缺陷台账（已清零）

> 修复过程与验收脚本见 [completed/DOC-FIX-PLAN-2026-11-01.md](completed/DOC-FIX-PLAN-2026-11-01.md)，
> 本表只记状态。**新增缺陷按同样格式登记，修完把状态改为「已修（日期）」，不要在这里补方案细节。**

| ID | 缺陷（一句话） | 状态 |
|---|---|---|
| DOC-1 | `AGENTS_STYLE.md` 设计 Token 名 100% 失效（60 个未定义名） | ✅ 已修（2026-11-06，全量迁移短名制，旧名 0 残留） |
| DOC-2 | `variables.scss` 文件头注释的 `docs/token-shorthand.md` 路径失效 | ✅ 已修（2026-11-06） |
| DOC-3 | 10 份被删除的审查报告未归档（本文件第三节台账） | 台账已建，**不计划恢复**（明确不做） |
| DOC-4 | `AGENTS_BUILD.md` 要求登记审查报告但原无命名/归档约定 | ✅ 已修（2026-11-06，补分片指引） |

## 五、强制规则（2026-11-01 起生效）

1. **位置由状态决定**：`docs/参考/` = 仍准确的长期参考；`docs/` 根 = 未完成的计划/待办；
   `docs/completed/` = 已完成/已失效/已作废。**新建计划默认放 `docs/` 根**，不得预先放进 `completed/`。
2. **归档 ≠ 删除**。文档失效时用 `git mv` 移入 `docs/completed/`，文件头加
   `> **归档说明（日期）**：为什么归档 + 被什么替代 + 是否还有效`。**禁止**直接 `rm`——
   本次 10 份报告被删后仍有 23 处引用，就是反例。
3. **归档前先查引用**：`grep -rn "docs/<文件名>"` 确认没有代码/README 依赖；有依赖的必须先改引用
   （改完复检断链），或先恢复再归档。
4. **一个结论只写一处**：同一份清单/流程/数字不在多处重复，引用写 `见 xxx.md §y`。
   规则分片（`AGENTS_*.md`）负责规则，`docs/` 负责背景与记录，两者不互相抄。
5. **增删改必须同步本文索引**。新增 docs 文档、归档、恢复，都要更新对应表格。
6. **审查报告命名**：`<模块>-<类型>.md`（类型：`review` 审查 / `audit` 审计 / `diagnosis` 诊断），
   放 `docs/` 根，处理完后按第 2 条归档。
7. **完成即归档（或提示归档）**：文档对应改动全部完成、或已明确不做时，本轮立即按第 2 条归档并同步本索引；
   当前轮不便归档的（只做实现 / 只做核实 / 只做审查），必须在回复中提示「`<文件名>` 已完成，建议归档」。
   `docs/` 根不允许长期存留已完成文档。

## 六、写作约定

- 文档头写清：日期、审查/描述对象（具体到文件）、依据、方式（静态走查 or 实测）。
- 涉及结论的必须给证据定位（文件:行号 或 命令输出），行号要带版本/提交基线。
- 未验证的结论标"未验证"，不得写成事实。
