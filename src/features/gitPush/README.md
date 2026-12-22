# Git 推送 (gitPush)

完整的 Git 图形界面：推送/拉取/暂存/提交/差异/分支切换/提交搜索/统计中心，持久化项目路径映射。

> **平台支持：仅桌面端**。功能 ID 已登记在 `src/features/config.ts` 的
> `DESKTOP_ONLY_FEATURE_IDS`，`registerFeatures()` 在移动端（思源移动 App / 移动浏览器）
> 直接跳过注册：不注册 Dock/Tab 模型、不构造 `GitPushManager`（git 子进程 / `fs.watch` /
> NDJSON 索引均依赖桌面端能力）、不执行启动清扫。

## 功能

- **项目映射**：添加本地 Git 项目路径，持久化保存（不影响项目本身）
- **远程检测**：自动检测 `github.com`、`gitee.com`、`gitcode.com`、Gitea 远程仓库，支持远程名称辅助识别（不区分大小写）
- **多平台推送/拉取**：一键推送到/拉取自 GitHub / Gitee / Gitea，或全部操作，并发信号量限流
- **卡片布局（详细 / 手风琴）**：工具栏一键切换。手风琴模式把每张卡收起为单行摘要（名称 / 分支 / 最近提交 / 变更数 / Stash 数 / 冲突提示 / 各远程异常状态 / 主推送按钮），一次只展开一张卡片；偏好跨会话保存。收起行按行式列表整行铺满，Enter 展开、↑↓ 在行间移动，提交信息草稿与展开项在同一会话内跨折叠/跨视图保留；最近提交只展示相对时间（不展示提交消息，避免挤占项目名；日志未缓存时退回项目最近活动时间），Stash 数仅在已缓存时展示（不为摘要额外跑 git）。切到「有变更」视图会自动展开首个命中项目。手风琴展开与详细模式卡片挂载时会先刷新该项目工作区（外部编辑后的旧快照不再残留；进入刷新带 10s 最小间隔，避免详细模式切分类时整批项目各查一轮），手风琴展开且确有变更时自动定位到「变更」页签（详细模式卡片常开，保留各卡上次页签）。详细模式为等宽双列网格（窄面板自动单列、卡片按内容高度，奇数个项目不再出现整行尾卡），冲突区与拉取/推送操作栏位于页签之前；顶栏分支按前 4 个 + 「+N」折叠，当前分支在分支列表就绪前先由 pushStatus 占位展示。工具栏另有「紧凑密度」开关（隐藏 Markdown / 标签 / 备注 / 活动时间，偏好持久化）；LOG 页签计数达到抓取上限时显示「N+」
- **Compare / 创建 PR 深链**：推送下拉内按平台（GitHub / Gitee / Gitea）直达 Compare 页面，基线分支可在设置「常规」分区配置（默认 `main`）；CNB 暂不提供
- **提交模板**：提交表单可选模板一键套用（支持 `{branch}` / `{files}` 占位符），旁边的齿轮打开管理弹窗增删改；模板持久化并跨卡片共享
- **路径检查**：添加时检查路径是否为合法 Git 仓库
- **工作区变更**：查看暂存/未暂存/未跟踪文件，支持暂存、取消暂存、查看着色 diff、丢弃更改。变更文件的目录树不再是独立弹窗，而是作为**审阅流侧栏**存在（「已暂存 / 未暂存」两分区各自成树、按目录分组折叠、路径关键词筛选、全部展开/收起、分区级暂存全部/取消暂存全部、行内勾选暂存；目录行显示子树变更计数，当前所在文件高亮）
- **工作区文件浏览器（只读 Explorer）**：卡片顶栏「浏览工作区文件」按钮打开整库文件树（已跟踪 + 未跟踪且未被 `.gitignore` 忽略，`git ls-files -z --cached --others --exclude-standard`），目录折叠、按扩展名图标、路径筛选（命中时自动展开父目录）、变更文件 M/A/D/R/U 角标（点击切回工作区 Tab 并打开该文件差异）、文本/Markdown/图片预览（文本 256 KB、图片 2 MB 上限，二进制只显示元信息）、**行内复制文件名称 / 文件夹名称**、复制相对路径、在文件管理器中显示、用默认程序打开；**左树/右预览分栏可拖动**（共享 Splitter：分隔条拖拽 + 方向键微调，宽度按会话记忆），**弹窗可按住标题栏在窗口内任意移动**（视口 8px 钳制）；文件数上限 2 万条。列表**仅在打开弹窗时拉取一次**，卡片挂载零 git/磁盘开销
- **项目脚本（集成在工作区浏览器底部）**：工作区浏览器底部「项目脚本」面板（**默认展开**，可在面板头收起为一条栏；不再提供卡片顶栏独立按钮）。自动识别 `package.json` scripts（按锁文件判定 npm/pnpm/yarn）、`.NET` sln/csproj 命令与 `ps1/bat/cmd/sh` 脚本文件，点击运行/停止，左侧列表右侧实时输出（VS Code 底部 PANEL 形态）；**上/下分栏可拖高、左右脚本/输出分栏可拖动**（会话级持久化）；脚本会话由 `ScriptSessionStore` 托管 —— 收起面板或关闭弹窗都**不会中断进程**，重新展开自动接回运行中的输出；输出支持链接点击、复制、清空，并发上限 8 个
- **改动审阅弹窗（多文件连续流）**：左侧目录树索引 + 右侧全部变更文件自上而下连续排列，**文件头 sticky 固定在顶部**，滚动时始终知道当前在看哪个文件（滚动联动高亮侧栏对应文件）。数据层**一次 `git diff` 取回整个变更集**并按文件切分（2 个进程覆盖全部 tracked 文件，替代逐文件 N 个进程；未跟踪文件不在输出中，由流对缺失路径回退 `--no-index`）。渲染能力：着色 diff + 词级高亮（token 级 LCS 对齐，行内多处改动各自高亮）+ 行号双列；**三种布局**（统一 / 并排 / 自适应，自适应按可用宽度回退且边界带迟滞）；**视图开关**（行号显隐、仅改动，一条工具条统一控制全部文件段）；hunk 头展示 git 带出的所属函数/类名；两个 hunk 之间插入「⋯ N 行未变」折叠条（git 只带 3 行上下文，折叠条让相隔距离可见），**点击可按 20 / 80 / 320 逐级展开上下文**（按档位单文件重取，缓存键带 `@n` 与默认档隔离，到顶后不再显示展开入口）；单个文件段可折叠、超长 diff 先渲染前 200 行再按需展开；「已暂存且工作区又改动」的文件可在文件头切换暂存区/工作区两份差异；标题含全路径 tooltip、文件状态与重命名原路径；文件头支持暂存/取消暂存、丢弃、复制差异全文、复制路径；Esc 关闭、←/→ 切换文件、`]` / `[` 跳到上/下一处改动、`1` / `2` / `0` 切换布局
- **提交功能**：Conventional Commit 快捷类型选择、AI 生成提交信息（基于变更统计摘要，输出单行信息，支持思考模式控制）与 AI 深度生成提交信息（读取暂存区完整 diff 理解实际改动，输出「标题行 + 改动要点列表」的多行信息；与提交历史修正弹窗的两档生成同构）
- **AI 错误分析**：推送/拉取失败时日志面板提供「AI 分析」按钮，弹窗内流式分析失败日志，输出错误原因、解决方案与预防建议
- **提交历史**：查看当前分支最近 N 条提交记录，支持关键词/作者搜索过滤；行内支持删除任意历史提交（记录级删除、内容不变语义——被删提交的变更并入下一提交，最终文件内容不变；merge/HEAD 提交阻止；弹窗内「删除前自动备份」开关默认开启，执行前自动 bundle 备份、可经 reflog 恢复，关闭后跳过备份直接删除且选择持久化跨会话恢复；后代 hash 必然重写，已推送需手动强推）；修正提交信息弹窗提供两档 AI 生成：AI 生成修正（基于变更统计摘要，输出单行提交信息）与 AI 深度分析（读取该提交完整 diff 理解实际改动，输出「标题行 + 改动要点列表」的多行提交信息）
- **分支管理**：查看本地分支列表，一键切换分支（自动检测未提交变更）
- **Stash 暂存**：Git stash 存取恢复，支持 AI 生成描述
- **项目分类**：按颜色标签分组管理项目（管理入口在设置弹窗「分类」分区）
- **标签/备注**：项目标签（编辑弹窗内逗号分隔录入，卡片展示前 3 个并可展开，列表工具栏按标签多选筛选）、收藏/归档标记、项目备注与多设备路径备注
- **项目搜索（全局查找器）**：列表视图头部输入关键词即跨全部分类与智能视图查找，不受当前视图/分类 TAB 限制，并包含归档项目（卡片带「归档」角标）；匹配名称、主/备路径、标签、备注、设备名、各平台远程 URL 与分类名。结果按分类分组展示，列表上方提示命中共数与「已忽略当前视图/分类」，标签筛选叠加时给出提示；零命中显示明确空态并支持一键清除搜索（搜索词防抖 300ms，清空即时生效）
- **提交规则检查**：校验各项目提交信息是否符合 Conventional Commits 规则（type 限 feat/fix/chore/docs/style/refactor/test）与 GitHub 提交建议（描述不以句号结尾、描述不少于最短字数、多行消息标题与正文间空行），集中展示不合规提交及原因（merge 提交豁免且不计入检查数）；「描述过短」阈值可在设置弹窗「常规」分区自定义（默认 10 字）；另含 4 条可选规则：描述首字母大写（默认开，仅小写英文字母开头判违规）、WIP 临时提交检测（默认开，描述以 wip/todo/fixme/tbd 开头判违规）、scope 格式校验（默认关，开启后 scope 仅限小写字母/数字/连字符）、正文行长限制（默认开，body 每行超限判违规，阈值默认 72 可配）；规则改动保存后立即生效（基于已缓存提交实时重算，无需重新分析）；支持 AI 生成修正建议，并可修正 HEAD 或任意本地历史提交（个人项目版，历史重写后需自行 force push）；支持多选违规提交进行批量修正（批量弹窗内 AI 逐条生成 + 逐条保存，同项目内按新→旧顺序处理保证链式违规不丢修正）；AI 生成的提示词与生成后规范化共用同一份规则配置（可选规则按开关下发），规范化负责确定性修复 type/scope、首字母大写、标题正文空行与代码块/引号包裹，无法修复时降级启发式并在修正弹窗内提示；违规行支持直接删除历史提交（与 LOG Tab 共用 DropCommitDialog：记录级删除、内容不变语义，merge/HEAD/rebase 残留拦截，bundle 备份可恢复且「删除前自动备份」开关持久化）
- **仓库清理视图**：两段式 — ① 仓库体检（纯 git：.git 打包体积/对象总数 + 可达大文件 Top 50 与占比条形，非本地引用锚定的残留标注「远程引用/其他引用」徽章）；② BFG 历史清理（[BFG Repo-Cleaner](https://github.com/rtyley/bfg-repo-cleaner)）：大文件阈值清理 / 按名删除文件·文件夹 / 敏感文本全历史替换，走 mirror 裸仓库安全工作流（bundle 全量备份 → clone --mirror → BFG → gc → CAS 回写；其中备份为可选步，向导策略页勾选「清理前自动备份」默认开启，取消则不再生成恢复点、步骤条同步少一步），步骤条 + 实时日志；Java 运行时自动探测，bfg.jar 首次使用自动下载（Maven Central 主源 + GitHub 备源），结果页一键强推远端（强推后自动 fetch --prune + gc 收尾，清除本地残留）
- **统计中心**：面板顶栏「统计」入口内含三个分区——**项目状态**（远程覆盖率、待处理项目合并视图、平台配置与链接校验）、**提交分析**（提交概览[范围内 KPI + 项目提交堆叠柱（按跨度自适应日/周/月/季度/年）+ 横向条形排行 + 提交热力图（日/周/月矩阵）；显示范围支持最近一年 / 单个年份（过去年份=该年全年、今年=至今）/ 全部] / 规则检查 / 行数排行）、**代码报告**（团队总览 / 技术债务 / 代码热点 / 提交趋势[单项目区间]）；原「统计视图 / 提交分析 / 统计报告」三个并列入口收敛为一处，避免同名统计入口并存
- **报告一键导出 HTML**：代码报告分区工具条「导出HTML」按钮，把当前项目 + 当前时间范围的报告导出为**单个自包含 HTML 文件**（内联 CSS + 内联 SVG 图表，零外部依赖、断网可打开、可直接分享或存档）；覆盖团队总览 / 代码贡献度 / 技术债务 / 代码热点 / 提交趋势五个分区全部内容，K 线图按 `MAX_CANDLES` 分桶压缩保证宽度有界；弹原生保存对话框选定路径，写盘后自动打开；未生成/git 失败/零提交时不产出空文件
- **远程与本地一致性分析**：头部按钮打开弹窗，批量比对所有项目各本地分支与各远程分支（存在性/领先/落后/分叉），可选先 fetch --prune（默认开启），支持进度显示、七态汇总与"仅显示问题"过滤；结果持久化缓存（打开弹窗直接展示上次结果并显示分析时间）
- **行数排行视图**：「提交分析」视图内的内部 Tab，展示各项目**当前代码行数**（存量口径：工作区已跟踪文件的实际行数）排行，并给出**新建日期**（仓库首次提交）与**最后修改**（最后一次提交），可按文件格式过滤（扩展名多选排除列表）。列表只保留存量口径——不再展示历史累计的「新增/删除/净增」，因此分析**完全不抓取全历史 numstat**，只做 `git ls-files` + 文件行数统计，这是本视图刷新速度的关键前提
  - ⚠️ **「新建日期」口径**：`rev-list --max-parents=0`（历史根提交，多根时取最早那个）——**不是** `git log --reverse -1`（该写法恒返回 HEAD 时间，会让两列日期永远相同，详见 §行数统计快路径）
- **行数统计的增量刷新（JSON 槽）**：逐文件行数连同 `(mtime, size)` 一起落 `git-push-line-stats-store`。重新分析时逐文件 `statSync` 比对判据，**只重读内容变化过的文件**；`HEAD` 与 `gitdir` 都未变的项目直接复用项目汇总行，零 git 调用、零读盘。原实现每次分析都要 `readFileSync` 每个文件全文（只为数 `\n`），且判据是 `rootHash`（一次提交即全仓库重读），这是「行数分析慢」的唯一根因
- **本地提交索引（增量刷新）**：插件数据目录下的 NDJSON 提交索引，使统计中心「秒开 + 后台增量」而非每次重跑全量 `git log`。HEAD 未变的项目零 git 调用、零逐文件读盘；索引不可用时全部路径自动回退直接扫描 git（详见「性能优化 § 本地提交索引」）
- **扫描导入**：递归扫描目录批量导入 Git 仓库
- **推送账号（多账号认证）**：同一平台可配置多个账号（HTTPS 令牌 / SSH 私钥 / 提交身份覆盖），项目可绑定账号或跟随全局默认；git 子进程环境按需注入，**不修改任何 .gitconfig**（详见「§ 推送账号」）
- **远程配置**：添加/编辑/删除远程仓库，支持行内编辑 URL
- **独立窗口承载**：面板头部「在独立窗口打开」按钮，将面板弹出为独立浮动窗口（`addTab + openTab + openWindow` 官方 API，浮动窗口内自动隐藏该按钮）

## 目录结构

```
src/features/gitPush/
├── index.ts                         # registerGitPush() 入口
├── index.vue                        # 主面板（Dock / 独立窗口 tab 双形态；列表 + 统计中心 + 清理三入口）
├── GitPushManager.ts                # 门面：组合 managers/ 协作者 + addTab/openWindow 独立窗口承载
├── reportMetrics.ts                 # 代码统计报告纯函数层：numstat 解析 + 作者/文件聚合 + 债务/热点评分 + K 线分桶压缩
├── reportChart.ts                   # 提交 K 线图绘制配置：chart.js 数据集/坐标轴/影线插件（自 CandlestickSection 迁出）
├── htmlReport.ts                    # 报告导出纯函数层：CodeReportData → 单文件 HTML（内联 CSS + 内联 SVG 图表 + HTML 转义）
├── debtInsights.ts                  # 技术债务洞察纯函数：趋势推断 + 共变索引 + 严重度汇总（自 composables 迁出）
├── utils/                           # 纯函数层（按域拆分 + index.ts 汇聚，导出面与拆分前一致）
│   ├── index.ts                     # 汇聚导出（消费方统一从 "../utils" 导入，路径零改动）
│   ├── project.ts                   # 项目查找/排序/多设备路径解析/打开本地与网页
│   ├── platform.ts                  # 平台标志与远程识别、URL 归一化、推送需求判定
│   ├── fileStatus.ts                # 文件状态标记与 i18n 文案（图标/字符 + titleKey 解析）
│   ├── diffText.ts                  # diff 着色行解析（行号/hunk 作用域/未变行折叠条）、token 级词级高亮、AI 上下文预算采样
│   ├── diffLayout.ts                # diff 视图布局：并排视图 del/add 行配对、仅改动过滤、改动行判定
│   ├── gitOutput.ts                 # git 输出解析：porcelain / 提交日志 / 提交文件 / stash / 分支
│   ├── commitLogTime.ts             # 提交日志时间过滤（索引路径与 git log 路径共用同一口径）
│   ├── analysis.ts                  # 提交分析：类型前缀、日期聚合、热力等级、计数排行、项目提交序列
│   ├── format.ts                    # 展示格式化：相对与绝对时间、年份选项、分析状态、日志标签
│   ├── metrics.ts                   # 百分比与条形宽度、净增语义 class、行数排行预计算
│   ├── search.ts                    # 搜索高亮片段切分
│   ├── fileTree.ts                  # 目录树构建（变更文件树 + 整库文件树：目录分组拉平/折叠剪枝/子树计数/路径过滤）
│   ├── workspaceFile.ts             # 工作区文件浏览：类型分类/扩展名图标/只读预览读取（文本 256 KB、图片 2 MB、二进制嗅探）
│   ├── scriptScan.ts                # 项目脚本识别：package.json scripts / .NET 命令 / 独立脚本文件扫描与命令构建
│   ├── runtime.ts                   # 缓存裁剪、连续并发池、并发标志计数
│   └── errors.ts                    # 抓取失败分类与专用错误类型
├── managers/
│   ├── GitExecutor.ts               # git 子进程执行器（双池信号量限流 + abort 生命周期 + stdin 流式长驻进程）
│   ├── ProjectStore.ts              # 项目/分类/标签 CRUD 与内存缓存
│   ├── ReportOps.ts                 # numstat 提交日志/首提交日期/已跟踪文件/文件历史补丁（弹窗懒取）+ 增量扫描与 HEAD 快照
│   ├── CommitIndex.ts               # 本地提交索引引擎（NDJSON 追加写 + 游标查询 + 崩溃丢尾自愈）
│   ├── indexCoverage.ts             # 索引覆盖范围决策纯函数（能否跳过扫描 / 截断项目不重扫全历史）
│   ├── indexIo.ts                   # 索引磁盘 IO 抽象（FsIndexIO 生产实现 / 接口注入使纯逻辑可单测）
│   ├── indexDir.ts                  # 索引目录解析（resolvePluginDataDir() → <petal>/git-push-index）
│   ├── IndexedCommitLogOps.ts       # 提交日志读取：索引命中/增量补齐/异常降级 git（与桌面版同源）
│   ├── LineStatsScanOps.ts          # 行数统计扫描：缓存快路径/增量/全量三态（与桌面版同源）
│   ├── RemoteOps.ts                 # push/pull/fetch 全平台与单平台、推送状态检查
│   ├── SmartPullOps.ts              # 判断拉取：先比树 SHA（一致则合并保留提交），再 patch-id 判独有提交，安全时对齐远程
│   ├── WorktreeOps.ts               # 工作区状态/差异/暂存/提交/stash/分支/提交日志（含历史提交消息重写）
│   ├── RepoOps.ts                   # Tag 管理、冲突检测、远程配置、Git 配置查看、仓库扫描
│   ├── HistoryRewriter.ts           # 提交历史 DAG 重建器（消息改写/提交删除双策略：预计算重建计划 + 侧链 identity 跳过 + CAS 切回）
│   ├── FastImportRewriter.ts        # fast-import 流式重建执行器（cat-file --batch 批量查 tree + deleteall 全量 M 导入临时 ref）
│   ├── historyRewritePlan.ts        # 历史重写计划类型（RewriteEntry/RewritePlan，HistoryRewriter 与 FastImportRewriter 共享）
│   ├── BfgOps.ts                    # BFG 运行时层：Java 探测 + bfg.jar 下载缓存 + bfg 进程执行
│   ├── RepoCleanOps.ts              # 仓库清理编排：体检扫描（纯 git）+ BFG mirror 六步工作流
│   ├── CommitMsgGenerator.ts        # AI 提交信息与 stash 描述生成（含启发式降级）
│   ├── ScriptExecutor.ts            # 项目脚本子进程执行器（跨平台解释器 + 进程树停止）
│   └── ScriptSessionStore.ts        # 脚本会话托管（进程/日志与 UI 解耦，关窗不断；并发上限与日志裁剪）
├── types/
│   ├── index.ts                     # 类型桶（重导出 meta/storage + GitPushManager）
│   ├── scripts.ts                   # 项目脚本识别结果类型 + dotnet 动词 i18n 映射
│   ├── meta.ts                      # PLATFORM_META/FILE_STATUS_META 等共享常量（独立模块切断循环引用）
│   ├── indexCache.ts                # 本地提交索引的记录形状与元数据常量（零依赖，保证引擎可在 Node 单测加载）
│   ├── queryScheduler.ts            # 查询调度契约（ProjectQueryKind/ProjectQueryScheduler，切断 cardServices ↔ composable 循环）
│   ├── cardTab.ts                   # 卡片面板 Tab ID 类型（CardTabs 与 ProjectCard 共用）
│   └── storage.ts                   # 类型定义 + TypedStorage 持久化
├── composables/
│   ├── useGitPush.ts                # Vue 3 响应式状态层（聚合入口）
│   ├── useProjectCrud.ts            # 项目 CRUD 响应式封装
│   ├── useGitOps.ts                 # 推送/拉取/工作区/stash 响应式封装
│   ├── useGitTagsConflicts.ts       # Tag/冲突/模板/扫描导入
│   ├── useGitStats.ts               # 统计中心 · 项目状态分区 computed
│   ├── useCardServices.ts           # 卡片服务注入（inject CARD_SERVICES_KEY + 按项目 id 派生单项目 computed）
│   ├── useCardMenu.ts               # 卡片内联下拉菜单共享（provide/inject，顶栏与操作栏菜单互斥）
│   ├── useCardAccordion.ts          # 卡片布局上下文（手风琴：一次只展开一张，ListView provide）
│   ├── useCardLayout.ts             # 卡片布局偏好读写（详细 / 手风琴，持久化）
│   ├── useCardCompact.ts            # 卡片紧凑密度偏好读写（隐藏次要信息行，持久化）
│   ├── useCompareBaseBranch.ts      # Compare / 创建 PR 深链的基线分支读写（持久化）
│   ├── useProjectQueryScheduler.ts  # 项目查询调度器（单飞去重 + 分支名复用 + 新鲜度节流 + 脏标记，查询调度唯一权威）
│   ├── useCardData.ts               # 卡片 Tab 数据自包含（log/branches/stash/tags/冲突/diff/md）
│   ├── useWorkspaceFiles.ts         # 工作区文件列表按需加载（弹窗打开才拉取 + 会话缓存 + 手动刷新）
│   ├── useWorkspaceExplorer.ts      # 文件浏览器开关 + 角标 → 工作区差异的一次性定位请求（ProjectCard 瘦身）
│   ├── useScriptSessions.ts         # 脚本会话表 → 响应式信号桥（面板日志镜像 / 行状态 / 运行计数共用）
│   ├── useDayDragSelect.ts          # 日格拖拽选区状态机（起锚 → 掠过扩展 → mouseup 收尾并抑制补发 click）
│   └── useReportExport.ts           # 报告导出编排（校验 → 保存对话框 → 渲染 → 写盘 → 提示并打开）
├── components/
│   ├── common/                      # 复用组件（跨 ≥2 个视图引用，37 个；二次确认统一用共享 ConfirmDialog）
│   │   ├── AddProjectDialog.vue     # 添加项目弹窗
│   │   ├── SettingsDialog.vue       # 设置汇总弹窗外壳（左侧分区导航：常规 / 分类 / 显示 / 推送账号 / Git 配置）
│   │   ├── settings/                # 设置弹窗分区子组件（常规五分组的推送与链接/性能与超时/本地索引/实时探测/提交规则 + 分类）
│   │   ├── GitConfigSection.vue     # Git 配置管理面板（查看/编辑/新增/删除，全局/项目级）
│   │   ├── ScanImportDialog.vue     # 扫描导入弹窗
│   │   ├── EditProjectDialog.vue    # 编辑项目弹窗
│   │   ├── MarkdownPreviewDialog.vue# Markdown 预览弹窗
│   │   ├── GitConfigDialog.vue      # 项目级 Git 配置弹窗（内嵌 GitConfigSection，可读写；全局配置走设置弹窗分区）
│   │   ├── ConsistencyAuditDialog.vue # 远程与本地一致性分析弹窗（自包含，内嵌 useConsistencyAudit）
│   │   ├── SearchBox.vue            # 搜索框
│   │   ├── RemoteLinkList.vue       # 仓库链接与 Git 远程合并区块
│   │   ├── CloneLogPanel.vue        # 克隆日志面板
│   │   ├── EmptyState.vue           # 空态提示（无项目/无数据）
│   │   ├── LoadMoreButton.vue       # 加载更多按钮
│   │   ├── CommitFixDialog.vue      # 提交信息修正弹窗（HEAD amend + AI 生成，列表 LOG Tab 与规则检查共用）
│   │   ├── CommitTemplatesDialog.vue# 提交模板管理弹窗（名称/内容增删改，内容支持 {branch}/{files} 占位符）
│   │   ├── MenuPopover.vue          # 统一内联菜单容器（role=menu、↑↓/Home/End、打开聚焦首项、Esc 上报）
│   │   ├── DropCommitDialog.vue     # 删除历史提交弹窗（四项前置校验 + bundle 备份 + fast-import 历史重建删除，LOG Tab 与规则检查共用）
│   │   ├── BatchFixDialog.vue       # 提交信息批量修正弹窗（规则检查多选：AI 逐条生成 + 逐条保存 + 逐项状态）
│   │   ├── PanelHeader.vue          # 面板头部（搜索 + 三入口视图切换 + 批量旋转进度指示器）
│   │   ├── SectionTabs.vue          # 视图内分区切换条（提交分析 / 代码报告 / 统计中心共用）
│   │   ├── AnalysisToolbar.vue      # 分析/统计类视图统一工具条（状态文案 + 控件插槽 + 可选运行按钮）
│   │   ├── AnalysisGate.vue         # 分析类视图状态门（分析中占位/未分析空态/失败提示条 + 默认插槽；四分析视图共用）
│   │   ├── StatCardGrid.vue         # KPI 卡片网格（数值+标签+语义色，stat-card mixin 驱动；五处总览卡片共用）
│   │   ├── CommitFilesDialog.vue    # 提交文件列表弹窗
│   │   ├── CommitFilesList.vue      # 提交文件列表
│   │   ├── CommitFileDiffDialog.vue # 提交文件差异弹窗
│   │   ├── DiffLines.vue            # diff 共享渲染片段（统一/并排双模着色行，可关掉自带视图栏）
│   │   ├── DiffLineText.vue         # diff 单行文本（词级分段着色 + hunk 作用域弱化展示）
│   │   ├── DiffViewBar.vue          # diff 视图栏（图例 + 布局三态 + 行号 / 仅改动开关；流内全局共用一条）
│   │   ├── TagCommitDialog.vue      # 标签提交弹窗
│   │   ├── LineRankRow.vue          # 行数排行行（排名/名称/新建日期/最后修改/占比/总行数；clickable 时原生 button 可键盘激活；项目代码行数排行专用）
│   │   └── LineShareBar.vue         # 行数占比迷你条（轨道 + 填充 + 百分比文本；详情弹窗文件明细占比列用）
│   ├── ListView/                    # 列表视图专属（25 个）
│   │   ├── index.vue               # 列表视图入口容器（工具栏 + 分组循环卡片，纯渲染；提供手风琴上下文）
│   │   ├── ListViewToolbar.vue      # 列表工具栏（视图模式/归档/暂停/卡片布局/标签筛选）
│   │   ├── ProjectCard.vue          # 项目卡片编排层（仅 project prop，数据/操作全注入 + CardTabs 面板切换）
│   │   ├── CardSummary.vue          # 手风琴收起态摘要行（名称/分支/变更/冲突/同步状态/主推送）
│   │   ├── CardPushAllButton.vue    # 主推送按钮（推送全部 / 取消；操作栏与摘要行共用）
│   │   ├── CardHeader.vue           # 卡片顶栏信息区（星标/名称/路径/md 徽章/分支/标签/备注；操作按钮区委托 CardHeaderActions）
│   │   ├── CardHeaderActions.vue    # 卡片顶栏操作按钮区（平台链接/IDE/浏览文件/编辑/Git配置/删除，自包含 services/menu）
│   │   ├── CardRemotes.vue          # 远程仓库状态 + 冲突警告
│   │   ├── CardActionBar.vue        # 拉取/推送操作栏（单远程/推送全部/强制推送/Fetch）
│   │   ├── CardTabs.vue             # 多面板 Tab 切换条（CHANGES/LOG/STASH/TAG + 计数徽标，v-model）
│   │   ├── BranchCommitList.vue     # 提交历史（含搜索）
│   │   ├── BranchManageDialog.vue   # 分支管理弹窗（删除非当前分支；未合并时二次确认强制删除）
│   │   ├── ConflictSection.vue      # 冲突区
│   │   ├── OutputPanel.vue          # 命令输出面板（失败时内置 AI 分析入口）
│   │   ├── AiErrorAnalysisDialog.vue# AI 错误日志分析弹窗（流式）
│   │   ├── StashSection.vue         # Stash 管理区
│   │   ├── TagPanel.vue             # 标签面板
│   │   ├── WorkingTreePanel.vue     # 工作区变更面板
│   │   ├── DiffStreamDialog.vue     # 改动审阅弹窗（多文件连续流：changeset 取数/侧栏联动/滚动定位/键盘导航）
│   │   ├── DiffStreamSidebar.vue    # 审阅流侧栏（目录树索引：两分区成树 + 筛选 + 折叠 + 勾选暂存）
│   │   ├── DiffFileSection.vue      # 审阅流单个文件段（sticky 文件头 + 范围切换 + 行内操作 + 行数上限）
│   │   ├── WorkspaceExplorerDialog.vue # 工作区文件浏览器弹窗（编排层：按需拉取 + 筛选/展开态 + 文件区/脚本面板纵向分栏）
│   │   ├── WorkspaceExplorerMain.vue # 文件区（路径/加载/失败/空态分流 + 左树右预览分栏，分栏宽度会话级持久化）
│   │   ├── WorkspaceFileTree.vue    # 文件树（目录折叠/类型图标/变更角标/行内复制名称/本地分页）
│   │   ├── WorkspaceFilePreview.vue # 文件预览（文本/Markdown/图片 + 复制/定位/外部打开）
│   │   └── ScriptRunnerPanel.vue    # 底部项目脚本面板（脚本识别列表 + 实时输出；收起不断进程，VS Code PANEL 形态）
│   ├── StatsView/                   # 统计中心 · 项目状态分区（3 层信息架构 + common/ 共享组件）
│   │   ├── index.vue               # 分区入口容器（空态 + 统一工具条 + 概览/行动/明细三层编排）
│   │   ├── HealthOverview.vue      # 健康概览（推送状态分布条 + 四态图例 + 精简 KPI 行）
│   │   ├── PendingProjectsSection.vue # 待处理项目区块（全站唯一一份待处理清单表格）
│   │   ├── PlatformSection.vue     # 平台区块（覆盖率行内汇总 + 链接校验问题 + 每项目平台配置/一致性矩阵 + 分支一致性入口）
│   │   └── common/                 # 统计区块共享组件（StatsSection 区块包裹器 / PlatformTable 平台矩阵表格 / AllClear 全部正常空态）
│   ├── CommitAnalysis/              # 统计中心 · 提交分析分区（三视角 Tab：提交概览 / 规则检查 / 行数排行；9 个）
│   │   ├── index.vue                # 视图入口容器（三 Tab 编排 + 共用工具条/四态门；范围内 KPI/趋势/排行/热力图在此组合）
│   │   ├── ProjectCommitTrend.vue   # 每日项目提交趋势（chart.js 堆叠柱：与热力图同粒度，Top 8 + 其他，最新日期在最左，点击柱子联动明细）
│   │   ├── ProjectRankingSection.vue# 项目提交排行区块（横向前 50 名进度条：条宽按榜首归一、颜色按名次分配，与趋势图同序同色）
│   │   ├── HeatmapSection.vue       # 热力图区块（粒度/指标/分档阈值/摘要/选区状态，日粒度分布唯一出口；日/周最新在左、超宽横向滚动）
│   │   ├── DayCommitDetail.vue      # 当日明细面板（单击日格展开：项目分布堆叠条 + 时间/项目/首行信息）
│   │   ├── RangeCommitDetail.vue    # 区间统计面板（拖拽/Shift 框选展开：汇总 + 最活跃一天 + 项目/作者分布）
│   │   ├── CommitAnalysisSettings.vue# 分析设置（齿轮 popover 薄壳，表单复用 AnalysisSettingsForm）
│   │   ├── AnalysisSettingsForm.vue # 分析显示设置表单（范围/周起始/指标/密度/分级方式/颜色，popover 与设置汇总弹窗共用）
│   │   └── CommitHeatmap.vue        # 提交热力图（粒度随跨度自适应：≤1 年按日 / ≤2.5 年按周 / 更久按月）
│   ├── CommitRuleCheck/             # 规则检查视角的区块组件（无独立入口，由 CommitAnalysis 组合）
│   │   ├── RuleCheckOverview.vue    # 总览区块（检查数/不合规/合规率卡片 + 规则提示）
│   │   ├── ReasonDistributionSection.vue # 违规类型分布区块（紧凑 chips：标题与计数圆片同行）
│   │   └── ViolationListSection.vue # 不合规提交列表区块（条目 + 修正/删除入口 + 分页）
│   ├── RepoCleanPanel/              # 仓库清理视图专属（4 个）
│   │   ├── index.vue                # 仓库清理视图入口容器（体检扫描编排 + 区块组合 + 清理向导入口）
│   │   ├── RepoCleanToolbar.vue     # 顶部工具条（项目选择 + 大文件阈值 + 扫描按钮）
│   │   ├── LargeBlobSection.vue     # 大文件列表区块（体积 + 占比条形 + 分页）
│   │   ├── CleanWizardDialog.vue    # BFG 清理向导弹窗（策略表单 → 前置检查 → 执行 → 结果，四段式）
│   │   └── format.ts                # 字节人类可读化工具（formatBytes）
│   └── LineStats/                   # 行数排行视角的区块组件（无独立入口，由 CommitAnalysis 组合）
│       ├── LineRankingSection.vue   # 项目代码行数排行区块（吸顶表头 + 共享 LineRankRow 行，点击行打开详情）
│       ├── ExtFilterDialog.vue      # 文件格式过滤配置弹窗（扩展名多选排除列表）
│       ├── ProjectLineDetail.vue    # 项目行数详情弹窗（该项目的文件存量行数明细）
│       └── FetchFailuresDialog.vue  # 项目抓取失败明细弹窗（项目名 + 本地路径 + 原因分类 + 原始报错）
│   └── CodeReport/                  # 统计中心 · 代码报告分区（9 个；分区首次激活后才挂载）
│       ├── index.vue                # 代码报告分区入口容器（项目/时间范围选择 + 分区 Tab 编排）
│       ├── TeamOverviewSection.vue  # 团队总览分区（KPI 卡片：成员/总提交/新增行数合计/最活跃）
│       ├── AuthorContributionSection.vue # 代码贡献度分区（作者贡献排行 + 文件详情弹窗）
│       ├── TechDebtSection.vue      # 技术债务分区（债务摘要 + 严重度分组列表）
│       ├── HotspotSection.vue       # 代码热点分区（热点文件）
│       ├── CandlestickSection.vue   # 提交趋势分区（K 线/趋势图）
│       ├── DebtSummaryBar.vue       # 债务摘要条
│       ├── DebtFileDetail.vue       # 债务文件详情（LOC 懒加载）
│       └── FileDetailModal.vue      # 文件详情弹窗（diff 打开时按需懒取）
└── styles/
    ├── index.scss                   # 主面板样式（卡片骨架 + Stash/Tag/Output/Conflict 等；Tab 条已迁出）
    ├── CardHeader.scss              # 卡片顶栏信息区样式（操作按钮区 → CardHeaderActions.scss）
    ├── CardHeaderActions.scss       # 卡片顶栏操作按钮区样式（自 CardHeader.scss 迁出）
    ├── CardTabs.scss                # 多面板 Tab 切换条样式（自 index.scss 迁出）
    ├── CardSummary.scss             # 手风琴收起态摘要行样式
    ├── MenuPopover.scss              # 统一菜单容器的键盘焦点环与自定义项几何
    ├── CommitTemplatesDialog.scss    # 提交模板管理弹窗样式
    ├── CardRemotes.scss             # 远程状态区样式（从 index.scss 提取）
    ├── CardActionBar.scss           # 操作栏样式（从 index.scss 提取）
    ├── StatsPanel.scss              # 统计中心 · 项目状态分区样式
    ├── CommitAnalysisPanel.scss     # 提交分析面板样式（KPI 范围说明 + 横向条形排行）
    ├── ProjectCommitTrend.scss      # 每日项目提交趋势样式（堆叠柱滚动区 + 两侧箭头 + 项目色图例）
    ├── CommitAnalysisSettings.scss  # 提交分析显示设置样式（齿轮浮层 + 设置表单）
    ├── CommitHeatmap.scss           # 提交热力图样式（CSS 变量驱动行列数与密度 + 三种粒度栅格 + 分级着色 + 选中/焦点环 + 自绘 tooltip）
    ├── DayCommitDetail.scss         # 当日明细面板样式（标题行 + 时间/项目/信息三列行）
    ├── RangeCommitDetail.scss       # 区间统计面板样式（汇总格 auto-fit + 最活跃一天 + 双列分布）
    ├── CommitRuleCheckPanel.scss    # 提交规则检查面板样式
    ├── CommitFixDialog.scss         # 提交信息修正弹窗样式
    ├── DropCommitDialog.scss        # 删除历史提交弹窗样式
    ├── BatchFixDialog.scss          # 提交信息批量修正弹窗样式
    ├── RepoCleanPanel.scss          # 仓库清理面板样式（体检卡片 + 大文件列表 + BFG 向导弹窗）
    ├── LineStatsPanel.scss          # 行数统计面板样式（面板基座 + 单栏堆叠；工具条/汇总卡片/失败提示已收敛至共享）
    ├── AnalysisToolbar.scss         # 分析/统计类视图统一工具条样式
    ├── SectionTabs.scss             # 视图内分区切换条样式（提交分析 / 代码报告 / 统计中心共用）
    ├── AnalysisGate.scss            # 分析类视图状态门样式（失败提示条 .gp-analysishint）
    ├── StatCardGrid.scss            # KPI 卡片网格样式（五视图共用；原 .gp-stat-card/.gpa-card/.grc-card/.gls-card/.gpr-card 五份合一）
    ├── LineRankRow.scss             # 行数排行行样式（列模板单点定义 + 表头吸顶 + 数字列）
    ├── LineShareBar.scss            # 行数占比迷你条样式
    ├── ProjectLineDetail.scss       # 项目行数详情弹窗样式（弹窗尺寸 + 头部 + 文件明细表格）
    ├── ExtFilterDialog.scss         # 文件格式过滤弹窗样式
    ├── FetchFailuresDialog.scss     # 项目抓取失败明细弹窗样式
    ├── WorkingTreePanel.scss        # 工作区面板样式
    ├── DiffView.scss                # diff 着色行与视图栏样式（共享渲染片段用）
    ├── DiffStream.scss              # 审阅流弹窗样式（侧栏目录树 + sticky 文件头 + 连续流容器）
    ├── WorkspaceExplorer.scss       # 工作区文件浏览器样式（文件区/脚本面板纵向分栏、树行、变更角标、预览）
    ├── ScriptRunnerPanel.scss       # 项目脚本面板样式（头部栏/脚本行/输出控制台，与工作区同口径）
    ├── AiErrorAnalysisDialog.scss   # AI 错误分析弹窗样式
    ├── BranchCommitList.scss        # 提交历史列表样式
    ├── BranchManageDialog.scss      # 分支管理弹窗样式（分支行 + 删除入口 + 错误提示）
    ├── variables.scss               # 全局 Token 透传（已废弃：引用方已统一为 @/variables.scss，可删除）
    ├── _mixins.scss                 # 共享混入
    ├── Buttons.scss                 # .vp-btn 按钮体系
    └── Shared.scss                  # .gp-spin 旋转动画
```

## 架构

`GitPushManager` 为**门面（Facade）**，自身不含业务逻辑，按职责委托给 9 个协作者：

```
GitPushManager (facade)
  ├── GitExecutor      ← 唯一接触 child_process 的类；execGit 双池并发 + abort/destroy
  ├── ProjectStore     ← 依赖 Executor（detectRemotes）+ Storage；项目/分类/标签 CRUD
  ├── RemoteOps        ← 依赖 Executor + Store + Storage；push/pull/fetch/checkPushStatus
  ├── SmartPullOps     ← 依赖 Executor + Store + WriteLock；判断拉取（old-alignment 安全覆盖）
  ├── WorktreeOps      ← 依赖 Executor；工作区/stash/分支/提交日志/历史消息重写
  ├── RepoOps          ← 依赖 Executor；Tag/冲突/远程配置/Git 配置/扫描
  ├── BfgOps           ← Java 探测 + bfg.jar 下载缓存 + bfg 进程执行（直接接触 child_process/https）
  ├── RepoCleanOps     ← 依赖 Executor + BfgOps + WorktreeOps；体检扫描 + BFG 六步清理编排
  └── CommitMsgGenerator ← 依赖 Executor + WorktreeOps + Storage；AI 提交信息
```

外部调用方（composables / 组件）只与门面交互，协作者不对外暴露。

## API

### GitPushManager 核心方法

| 方法 | 说明 |
|------|------|
| `addProject(name, path, categoryId)` | 添加项目并自动检测远程 |
| `removeProject(id)` | 删除项目映射 |
| `updateProjectMeta(id, patch)` | 更新项目元信息（名称/标签/状态/备注/URL） |
| `pushToAll(id)` | 推送到全部已配置远程 |
| `pushSingle(id, target)` | 推送到指定远程 |
| `pullToAll(id)` | 从全部已配置远程拉取（--ff-only） |
| `pullSingle(id, target)` | 从指定远程拉取 |
| `smartPullSingle(id, target)` | 判断拉取：fetch 后先比两侧树的 SHA——完全一致（仅提交历史分叉，如远端把多条提交压成一条）时 `merge --no-ff` 并保留双方提交记录；随后用 patch-id 判断本地提交是否均为远端改写后的旧副本，确认无独有提交时直接 `reset --hard` 对齐远程（不建备份分支，旧提交仅能经 reflog 找回），有独有提交则不做任何修改 |
| `preflightPush(id, opts?)` | 推送前预检：`ls-remote` 探测各远程 head（不写 refs、不拉包），给出 `relation`（`upToDate` / `localAhead` / `behind` / `diverged` / `unknown`）与分叉时的 `equivalent`（两侧树 SHA 相同）；`needsDecision` 仍由 `moved` 决定。对象不在本地时降级为 `unknown`，绝不为此拉包 |
| `verifyRemoteHeads(id, opts?)` | 推送后逐端校验：`ls-remote --heads` 比对各远程分支 head 与本地 HEAD，返回 `synced` / `mismatch` / `unconfirmed`（读取失败或分支不存在）。只读、不拉包，失败只标「未确认」不影响推送结论 |
| `checkPushStatus(id, opts?)` | 检查 ahead/behind/noUpstream（纯本地比对跟踪 ref，不发起网络请求） |
| `getWorkingTreeStatus(path, opts?)` | 解析 `git status --porcelain` |
| `getFileDiff(path, file, staged)` | 获取单个文件 diff（未跟踪/新增文件常规 diff 为空时回退 `--no-index` 展示完整内容；失败返回空串，文案由视图层 i18n 呈现） |
| `getChangesetDiff(path, staged)` | 一次 `git diff` 取回整个变更集并按文件路径切分（审阅流首屏用；1 个进程覆盖全部 tracked 文件，未跟踪文件不在结果中，由视图层回退 `getFileDiff`） |
| `stageFile / stageAll / unstageFile / unstageAll` | 暂存操作 |
| `discardFile(path, file, staged, status)` | 丢弃更改 |
| `commit(path, message)` | 提交暂存内容 |
| `generateCommitMessage(path)` | AI / 启发式生成提交信息（单行，上下文为变更统计摘要） |
| `generateCommitMessageDeep(path)` | AI / 启发式深度生成提交信息（多行，上下文为暂存区完整 diff 按文件分块；无 API Key / 生成失败时降级为单行启发式） |
| `getAiConfig()` | 读取超级面板 AI 配置（统一入口 `@/utils/aiApi`，供 AI 错误分析弹窗使用） |
| `getCommitLog(path, count?)` | 获取最近 N 条提交记录 |
| `getCommitShortStats(path, count?)` | 获取最近 N 条提交的变更规模（文件数/增删行数），供 LOG Tab 行悬停提示；`--shortstat` 批量单命令（须批量：逐条 `git show --shortstat` 约 260ms/条），上限 500 条 |
| `getNumstatLog(path, since?, maxCount?)` | 获取 numstat 提交日志（每文件增删行；供代码统计报告聚合） |
| `getCommitStatsLog(path, maxCount?)` | 行数统计专用单命令抓取：numstat + hash/message/author/date（替代原 getCommitLog + getNumstatLog 双命令） |
| `getIndexedCommitLog(project, {maxCount?, sinceDays?, forceRebuild?})` | **索引驱动的提交抓取**：HEAD 未变零 git 扫描，否则增量补抓后落盘；返回 `source`（`index`/`incremental`/`git`）标识数据来源 |
| `getIndex(project)` / `getIndexStatus()` | 获取索引实例 / 索引状态摘要（目录 + 各项目提交数与截断标记） |
| `clearIndex()` / `setIndexEnabled(on)` / `isIndexEnabled()` | 清空索引 / 索引开关读写 |
| `getIndexMaxCommits()` / `setIndexMaxCommits(n)` | 单项目索引提交上限读写（钳位 1000~100000） |
| `getBranches(path)` | 获取本地分支列表 |
| `switchBranch(path, branch)` | 切换分支（检测未提交变更） |
| `deleteBranch(path, branch, force?)` | 删除本地分支（默认 `-d`，未合并时由 git 拒绝；`force=true` 走 `-D`；当前分支前置拦截） |
| `getCategories / addCategory / updateCategory / deleteCategory` | 分类 CRUD |
| `moveProject(projectId, categoryId)` | 移动项目到指定分类 |
| `addRemote / removeRemote / setRemoteUrl / renameRemote` | 远程仓库管理 |
| `getStashList / stashSave / stashPop / stashApply / stashDrop` | Stash 操作 |
| `generateStashDescription(path)` | AI 生成 Stash 描述 |
| `scanForGitRepos(dirPaths)` | 递归扫描一个或多个目录查找 Git 仓库（多根合并去重） |
| `getGitGlobalConfig / setGitGlobalConfig / unsetGitGlobalConfig` | Git 全局配置查看/写入/删除（设置弹窗内管理） |

### 共享常量

- `PLATFORM_META`：远程平台元数据（GitHub/Gitee/Gitea 单个数据源），供 index.vue / StatsPanel / useGitPush 共用
- `COMMIT_TYPE_VALUES`：Conventional Commit 类型数组，单一数据源
- `FILE_STATUS_META`：文件变更状态元数据（`icon` + `titleKey`，**模块层零文案**）——文案统一经 `utils/fileStatus.ts` 的 `fileStatusText(file, i18n)` / `fileStatusTitle(file, i18n)` 在视图层解析（列表 tooltip、差异弹窗徽章同源）

## 使用

1. 在超级面板中启用「Git 推送」
2. 点击「添加项目」，输入名称和选择项目路径
3. 面板自动检测 GitHub/Gitee/Gitea 远程
4. **列表视图**：打开面板不自动选择分类（显示「请选择分类」提示，零 git 调用）；点选顶部分类 TAB 后加载该分类下项目的工作区变更与推送状态
5. **统计中心 · 项目状态**：进入不会自动加载，点击「加载项目状态」后才读取全部项目状态（同会话内再次进入直接展示缓存）；查看远程覆盖率、待处理项目汇总、平台配置与链接校验；区块标题右侧可打开分支一致性分析
6. **统计中心 · 提交分析**：提交概览 / 规则检查 / 行数排行三个内部 Tab；提交概览的 KPI、项目排行、每日堆叠柱与热力图共用同一「显示范围」，趋势图柱点击会联动下方明细；行数排行可按需勾选要排除的文件格式
7. **统计中心 · 代码报告**：进入视图即展示**上次结果**（毫秒级，头部标注生成时间）并在后台增量刷新——
   仓库 HEAD 未变的项目不产生任何 `git log`；有提交的项目只补抓新增提交。切换时间范围/项目会立即重算并刷新
8. 使用拉取/推送按钮同步远程仓库
9. 暂存文件 → 生成/输入提交信息 → 提交
10. 点击头部「在独立窗口打开」按钮，将面板弹出为独立浮动窗口（关闭浮动窗口页签自动移回主窗口）

## 存储

项目映射和分类通过 `PluginStorage` + `TypedStorage` 持久化，存储 key：
- `git-push-projects`：项目列表
- `git-push-categories`：分类列表
- `git-push-concurrency`：Git 并发数配置
- `git-push-card-layout`：卡片布局（`detailed` 全部展开 / `accordion` 手风琴，默认 `detailed`）
- `git-push-card-compact`：紧凑密度（隐藏 Markdown / 标签 / 备注 / 活动时间等次要信息行，默认关闭）
- `git-push-compare-base`：Compare / 创建 PR 深链的基线分支（默认 `main`）
- `git-push-gitea-site-url`：自建 Gitea 站点地址（空串 = 使用原默认地址；只影响平台官网入口与 Gitea 远程识别，修改后经用户确认才迁移项目链接与 git remote）
- `git-push-diff-prefs`：差异查看偏好（布局 / 行号 / 仅改动 / 换行）
- `git-push-report-cache`：代码统计报告结果缓存（秒开上次结果；数据新鲜度由提交索引的后台增量刷新保证）
- `git-push-index-meta`：本地提交索引元数据（每项目的仓库身份/HEAD 判据、截断游标、覆盖范围）
- `git-push-index-enabled`：提交索引总开关（默认开启；关闭后统计路径全部回退直接跑 git）
- `git-push-index-max-commits`：单项目索引提交上限（默认 20000，钳位 1000~100000）
- `git-push-scan-dir`：上次「导入」使用的扫描目录（下次打开弹窗预填，仅在扫描成功后写入）
- `git-push-scan-dirs`：上次「导入」使用的多个扫描目录列表（新版优先读写；为空时回退旧版 `git-push-scan-dir`）
- `git-push-profiles`：推送账号列表（HTTPS 令牌以 `enc:` 密文落盘，明文只在运行时内存）
- `git-push-default-profile`：全局默认推送账号 ID（空串 = 不套用任何账号）

## 推送账号（多账号认证）

设置弹窗「推送账号」分区管理账号；「编辑项目」弹窗把项目绑定到某个账号（或「使用系统 Git 配置」强制不套用）。

**账号能力**（三者至少填一项）：

| 能力 | 机制 | 说明 |
|------|------|------|
| 提交身份 | `GIT_AUTHOR_*` / `GIT_COMMITTER_*` 环境变量 | 所有 Git 版本可用；只影响本项目新建的提交/标注 tag |
| SSH 私钥 | `GIT_SSH_COMMAND`（`-i <path> -o IdentitiesOnly=yes -o BatchMode=yes`） | 仅对 SSH 远程生效；无 agent 时快速失败而非挂起，首次连接需已在终端接受主机指纹 |
| HTTPS 令牌 | `GIT_CONFIG_COUNT` 注入 `http.https://<host>/.extraheader`（Basic 认证头） | 令牌**只发送到对应主机**，且只进环境变量、**绝不进 argv**（防进程列表泄露）；Git ≥ 2.31（低于此版本令牌跳过并在设置中提示，提交身份与 SSH 仍生效） |

**解析顺序**（`GitPushManager.resolveGitEnv` → `GitExecutor` 注入的环境解析器）：git 子进程 cwd → 项目路径（含多设备备选路径，Windows 大小写不敏感）→ 项目绑定（`PUSH_PROFILE_SYSTEM_ID` 强制系统配置；绑定账号已删除回退全局默认）→ 环境变量。认证类变量只对网络命令（push/pull/fetch/ls-remote）注入，本地命令不携带令牌。

**安全边界**：令牌经 `encryptSettingStrict`（AES-GCM）加密落盘，解密失败该主机凭据静默跳过（回退系统凭据）；保存时令牌留空 = 保留原密文；删除账号会同时清空仍绑定它的项目；全程不写 `.gitconfig`、不改 credential helper。

> **索引数据本体不走 `loadData`**：提交与文件变更存在插件数据目录
> `<workspace>/data/storage/petal/<plugin.name>/git-push-index/` 下的 NDJSON 追加日志中，
> 避免把体积可观的提交明细塞进思源的数据文件（`localStorage`/`loadData` 均为整文件读写）。
> 该目录可被用户直接删除，删除后下次统计自动重建。

## 实时探测（变更 / 推送 / 需拉取）

面板可近乎实时地反映「有变更 / 待推送 / 需拉取」，且空闲时几乎不消耗资源。设置弹窗「常规」分区可逐层开关。

### 为什么不能靠「轮询 git」实现

实测（Windows 10 / git 2.53，i7-11800H）：

| 命令 | 耗时 | 说明 |
|---|---|---|
| `git --version` | **≈ 207ms** | 纯进程启动，什么都不做 |
| `git rev-parse HEAD` | ≈ 250ms | 能做到的最廉价探测 |
| `git status --porcelain` | ≈ 250ms | 全量工作区扫描 |

**最廉价的探测与全量查询同价** —— 耗时由「进程启动费」主导，命令本身只占约 30ms（文件扫描量从 1000 到 5000 文件仅相差约 27ms）。
因此「先探测再决定是否刷新」的快速路径是**净亏**（探测 + 全量 ≈ 2× 单次全量），这也是 `WorktreeOps` 移除 `fastWhenClean` 的同一结论。
唯一有效的方向是**减少 git 调用次数**，最好是**根本不调用**。

### 三层结构（成本从零到高，各层覆盖能力互补）

| 层 | 实现 | 成本 | 能发现 | 不能发现 |
|---|---|---|---|---|
| ① 文件监听 | `ProjectFsWatcher`（`fs.watch`，.git 源 + 可选工作区根） | **0 次 git 进程**；工作区根会收到系统事件 | .git 源：提交、切分支、fetch、push、merge/rebase、stash、reset；工作区源（仅 Windows、默认关闭）：编辑器保存/新建/删除 | 默认只监听 .git，编辑器保存靠轮询；工作区源覆盖的槽位有限，系统丢事件时也靠轮询兜底 |
| ② 工作区轮询 | `useGitProbe` + **mtime 预筛** | 未变时 0 次进程；变了才 1 次 | 未提交的改动、未跟踪文件 | 远程新提交（需网络） |
| ③ 网络轮询 | `useGitProbe` → `refreshRemote` | 1 次网络往返 | **需拉取（behind > 0）** | — |

**关键取舍**：三者中只有「需拉取」需要网络。`fetch` 是网络往返，故**默认关闭**，开启后也强制 ≥ 5 分钟；
而「有变更 / 待推送」可纯本地判断，因此可以做到近实时。

### 不卡的五个机制

1. **文件监听替代轮询**（第 1 层）：git 操作会改写 `.git` 下文件，优先递归监听整个 gitdir，平台不支持时回退到 `HEAD` / `index` / `refs` / `packed-refs` 等显式目标。
   `.git` 与可选工作区根共用**每项目一份防抖状态**：一次 `commit` 或 checkout 连改 index、refs 与工作树时只发一次通知，避免两套监听各查一次摘要。
   工作区根仅 Windows、仅展开和视口相交的最多 4 个项目、默认关闭；按稳定期 + 最大等待 + 最小间隔合并，查询期间再变脏会尾随补查一次。构建目录只降频不丢弃（可能有已跟踪文件），隐藏/暂停/删除项目立即释放句柄。
2. **mtime 预筛**（第 2 层）：先用一次 `fs.stat` 比对 `.git/index` 的 mtime（微秒级、**零子进程**），未变则跳过本轮 `git status`。
   判据同时含 `.git/HEAD` 文件文本（覆盖切分支 / checkout / detached 切换等不动 index 的场景）；
   **HEAD 判据是读文件、不是跑 `rev-parse`** —— 旧实现每轮每项目 spawn 一次 `git rev-parse HEAD`，
   空闲 CPU 与「0 进程」承诺直接矛盾（已于 2026-10-19 修复，见 `docs/completed/gitPush-memory-cpu-review.md` §P0-3）。
   预筛是**保守**设计：任何不确定路径（`.git` 非目录、index/HEAD 不存在、stat/read 抛错）一律交回 git 定夺，正确性不依赖预筛。
3. **指数退避**：连续无变化时间隔翻倍（15s → 30s → 60s → 上限 120s），一旦发现变化立即回到基准。
   多项目各项目独立退避，整轮节奏取**最小间隔**，故「有一个项目近期动过」时整体仍按快节奏跑。
   ⚠️ 退避推进与「本轮是否真查」解耦：预筛判「无变化」是 0 进程的可靠结论，同样要推进退避；
   旧实现只在真查后翻倍，导致间隔永远卡在 15s 基准（已修复）。
4. **可见性门控**：面板不可见（Dock 隐藏 / 页签切走，按**根元素真实可见性**判断，而非仅 `document.visibilityState`）
   或 git 全局暂停时不轮询（暂停恢复时立即补一轮）；窗口重新获得焦点时补一轮本地状态（**2s 合并窗口 + 在途轮询合并**，
   避免切窗即风暴），离开超过阈值（默认 30 分钟）再补一次 `fetch` —— 这是「需拉取」最自然的发现时机。
5. **按可见集合降峰**：从未在前台展示过的项目（用户还没点选其分类）只建预筛基线（stat + 读 HEAD，0 进程），
   首轮不发起任何 git 查询；Dock 建监听时的 gitdir 解析带 5 分钟缓存并限流并发 6。

### 与调度器的关系（重要的架构约束）

探测层**不自己发 git 命令**，只决定「何时」调用既有入口（`scheduler.loadStatus` / `refreshRemote`），
去重 / 单飞 / 新鲜度一律仍归 `useProjectQueryScheduler`。文件监听命中时也只调 `scheduler.invalidate()` 标脏，
由既有 `consumeDirty` 链路驱动卡片按需重载 —— **刻意不引入第三条派发路径**
（`useProjectQueryScheduler` 顶部注释警告过该反模式）。

### 单项目查询的进程数优化（porcelain v2 + ref 模式过滤）

**前提认知**：在装了实时扫描安全软件的环境中，单次 git 调用 0.5~1s 里几乎全是
**进程创建**开销，仓库实际工作量只占几百毫秒。实测分解（本仓库 2118 个文件）：

```
git --version（不碰仓库）      632ms   ← 纯进程创建
git rev-parse --git-dir        674ms   ← 多 42ms
git status --porcelain        1208ms   ← 多 534ms（这才是真正扫描工作区）
```

**结论**：优化单条命令内部毫无意义，**减少进程调用次数**才是唯一有效杠杆。
（也因此 `core.fsmonitor` / `untrackedCache` 这类官方机制在此类环境下实测**反而不如不开**，
它们优化的是那 534ms，却额外引入 daemon IPC 开销。）

基于此做了两项：

1. **`status --porcelain=v2 --branch` 合并分支名查询**（`parseWorktreeStatusV2`）。
   v2 的 `# branch.head` 已含分支名，故一次调用同时拿到分支名与工作区状态，
   取代原先「`rev-parse --abbrev-ref HEAD` + `status --porcelain`」的两次进程。
   解析器对 4 类易错场景有真实输出驱动的单测：重命名（v2 是 `新路径<TAB>旧路径`，
   与 v1 的 `old -> new` **方向相反**）、冲突（`u` 行）、detached（`(detached)` 归一化为空串）、
   空仓库（`# branch.oid (initial)`）。
   ⚠️ detached 必须归一化为空串：下游 `checkPushStatus` 依赖「空分支名则提前返回」，
   否则会构造 `remote/HEAD...HEAD` 触发 ambiguous argument，误判成 noUpstream（虚假 needsPush）。
   v2 失败时自动回退到旧的双调用路径，不改变失败语义。

2. **`for-each-ref` 加 ref 模式过滤**（`readRemoteAheadBehind`）。
   从遍历全部 `refs/remotes` 改为 `refs/remotes/*/${branch}`。
   原先取全量再 `endsWith` 过滤，而 `refs/remotes` 下还混着符号 ref（`origin/HEAD` 之类）
   和其他分支；实测某仓库 8 个条目里**有 4 个是符号 ref**，过滤后遍历量减半。
   ⚠️ 必须用**单星号**：单星号只匹配「远程名」这一段，分支名本身可含斜杠
   （`refs/remotes/*/feature/login` 已实测能正确匹配）。并保留 `endsWith` 兜底，
   防止分支名含 glob 特殊字符（`*`/`?`/`[`）时匹配面被放大。

**实测收益**（本仓库，20 项目场景）：

| 指标 | 优化前 | 优化后 |
|------|--------|--------|
| 每项目 git 进程数 | **3** | **2**（−33%） |
| 分支名 + 工作区两段耗时 | 1037ms | 652ms（−37%） |
| `for-each-ref` 耗时 | 808ms | 578ms（−28%） |

⚠️ **不要在 `loadWorkingTree` 里预先 `resolveBranch`**：一旦预先解析，
v2 合并省下的那次进程又被赔回去。`loadStatus` / `handleRefreshWorkingTree` 均已改为
「不传分支名 ⇒ 让 v2 自己取 ⇒ 回填缓存」，缓存回填后可被后续 `pushStatus` 查询零成本复用。

### 已监听数 = 0 怎么办

设置弹窗内「文件监听」开关旁会显示已监听项目数。若开关为开但显示 0，说明环境不支持 `fs.watch`
（无 Node / 路径不可用），此时**功能自动降级到第 2 层轮询**，全部变化仍能被捕获，只是延迟高一些（轮询间隔），无需人工处理。

## 性能优化

- **并发信号量**：git 命令并发上限可配置（**默认 10**，设置页可调范围 1~16；10 是常见环境拐点，上限放宽用于 EDR/实时扫描等进程创建受限环境，详见 `types/storage.ts` 的实测注释），本地命令与网络命令独立双池且各自受该上限约束（双池分离使本地命令洪流不挤占 push/fetch 通道），批量加载/刷新的批内并发跟随该设置
- **批次加载**：打开列表视图不加载任何项目（未选择分类 = 零 git 调用），点选分类后仅加载该分类的项目状态；提交日志/分支/Stash 按展开懒加载
- **智能视图状态**：需推送 / 有变更走全量 pushStatus；收藏 / 归档按各自项目集补齐最小状态并标记「已展示」，因此后台探测会持续轮询这些项目（历史实现漏标，导致收藏页状态不自动刷新）
- **统计页手动加载**：进入「项目状态」**不会自动刷新**（不发起任何 git）；同会话内已加载过则直接展示缓存，否则显示未加载空态，由用户点击「加载项目状态」触发。加载按 **800ms 渲染预算**先出一部分，其余转后台独立并发池补齐（不占全局批次锁，切视图不被长任务堵住）；链接一致性审计在状态加载完成后才跑。暂停/卸载后剩余项目不再发起
- **卡片态会话缓存**（`useCardData` 模块级 LRU，键为 `项目 id + 主路径`，上限 32）：切分类 / 切智能视图会卸载卡片，回到原分类时直接命中缓存（日志/分支/Stash/Tag/差异缓存、显示条数、在途查询与失败冷却全部保留），不再重跑 4~5 次 git；卡片 Tab 选择也按项目记忆，重挂载时恢复
- **查询调度器**（`useProjectQueryScheduler`，查询调度的唯一权威，三档职责互不重叠）：
  - **单飞**：同 `(项目, 查询域)` 在飞时共享同一 Promise，任何入口的并发调用都不产生额外 git 子进程；失败不缓存，允许立即重试
  - **分支名复用**：`rev-parse --abbrev-ref HEAD` 是 pushStatus 与 workingTree 的共同前置，解析一次后缓存分发，每轮操作至多 1 次
  - **新鲜度节流**：成功后记录时间戳，`ensure` 模式跳过已有缓存的项目，`minIntervalMs` 抑制自动刷新的重复查询
  - **脏标记**：父层写操作标脏 + 单值 `epoch` 递增，卡片消费脏集按需重载（取代原先每卡片 5 个 watch 读取同一个 Record 的 O(卡片数 × 域数) 求值）
- **远程刷新单管线**：`refreshRemote` 统一「刷新远程配置 → fetch 一次 → 状态重查」，原先「Fetch」与「刷新远程状态」两条各自 fetch 的路径合并为同一单飞键，同时触发只产生一轮网络请求
- **共享 rev-parse**：统计中心与列表视图经调度器 `loadStatus` 单次获取分支名分发给 pushStatus + workingTree
- **进入页面降峰（2026-10-19）**：针对「每次进入页面 CPU 暴涨」完成一轮修复，详见
  [`docs/completed/gitPush-memory-cpu-review.md`](../../../docs/completed/gitPush-memory-cpu-review.md)。要点：
  - 删除每张卡片的 `window focus` 监听（原 N 卡获焦即 N 路 force 查询），窗口获焦统一由探测层处理并 2s 合并；
  - 预筛的 HEAD 判据改为读 `.git/HEAD` 文件（每轮每项目 0 次 `rev-parse`）；
  - 退避推进与「是否真查」解耦；面板隐藏（按根元素真实可见性）即暂停轮询；
  - Dock 建监听不再逐项目额外跑一次 `rev-parse HEAD`，gitdir 解析带 5 分钟缓存 + 并发 6；
  - `probe.start()` 幂等、轮询在途合并；`useRepoLinkAudit` 改为进入统计中心才跑且 6 并发；
  - Dock 面板注册 `destroy` 且 `init` 幂等卸载（旧实现只 mount 不 unmount，插件重载后探测链/f`fs.watch` 残留）；
  - `GitExecutor` 增加销毁守卫、`LineStatsStore` 改为 JSON 槽 + 内存态（卸载时清空缓存）、`CommitIndex` 落地段上限淘汰。
- **刷新不白跑**（`useRefreshOps.handleRefresh`）：刷新前后各取一次工作区快照，仅在**确实变化**时才标脏 `log/branches/stash`。
  改造前无条件标脏，使每次「刷新」（绝大多数是 fetch 后确认无变化）都白跑 3+ 次 git 子进程 —— 按每次固定约 210ms 进程费计，单项目单次刷新即浪费约 0.6s。
  快照含分支名与各计数（覆盖提交/暂存/丢弃/切分支/commit 全部会改动这些域的本地操作）；
  任一快照缺失（首次加载）一律按「已变化」保守处理，宁可多标脏一次也不让卡片停留在陈旧数据上
- **工作区状态单次读取**：全场景统一 `git status --porcelain` 一次调用。
  原「干净工作区快速路径」（先 `--untracked-files=no` 探测再补跑全量）已移除——实测为净亏：
  探测 + 全量 ≈ 505ms vs 单次全量 ≈ 255ms，且 `-uno` 与全量几乎同价（≈250ms）。
  根因是每次 git 调用的**进程启动费**（本机 `git --version` 即 ~310ms）主导耗时，
  文件扫描量影响极小（1000 → 5000 文件仅 251ms → 278ms）。
  故优化方向是减少 git 调用次数，任何不减少调用次数的「探测式快速路径」都是负收益。
  注意：全量 `--porcelain` 仍会执行（未跟踪清单必须由它得出），因此 index 的 stat 缓存刷新语义与改造前一致
  ——不做「跳过全量」的短路，否则后续 `git add` 等写操作要重新哈希全部文件。

### 行数统计的增量刷新（`managers/LineStatsStore.ts` + `managers/lineScan.ts`）

行数排行刷新慢的根因有三个，都在这一层解决：

1. **每项目 3~4 次 git 调用** —— 实测单次 `git` 调用 **300–500 ms，几乎全是 Windows 进程创建开销**，与数据量无关。原实现每项目跑 `log -n1` + `rev-parse --absolute-git-dir` + `ls-files` + `log --reverse -1`，几十个项目时仅进程启动费就是几十秒。**这是最要命的一环。**
2. **逐文件 `readFileSync` 全文只为数 `\n`** —— 已跟踪的 `dist/`、`*.min.js`、lock、2MB 以下的图片都会走这条路，几十个项目 × 数千文件 = 几十万次全文件读取。
3. **判据是 `rootHash`（HEAD 一变即全部作废）** —— 一次提交就让整仓库重读。

本层把逐文件行数连同 `(mtimeMs, size)` 一起落 `git-push-line-stats-store`（JSON 槽）：

| 数据结构 | 用途 |
|----|------|
| `projects[id]` 汇总 | 存量总行数 / 文件数 / 首末次提交 / `HEAD oid` 判据 / 仓库身份 / 分析时间 |
| `projects[id].files` | `[path, lines, mtimeMs, size]` 元组：行数（`null` = 二进制/超 2MB/读失败） |

**快路径**（`GitPushManager.scanProjectLineStats`，逐级降低开销）：

1. **生命周期快照只用 2 次 git**：`getRepoLifecycle` 用 `log -n1`（HEAD oid + 末次提交时间）与 `rev-list --max-parents=0 --format`（根提交时间）**并发**拿齐三项信息。原实现需 3 次（多一次 `rev-parse --absolute-git-dir`）。
   - ⚠️ **根提交时间不能用 `git log --reverse -1` 取**：`--reverse` 作用于**已按 `-n 1` 截断的输出**（先截成 1 条 = HEAD，再反转这一条），结果恒等于 **HEAD 的时间** ⇒ 「新建日期」与「最后修改」永远相同。`rev-list --max-parents=0` 按「无父提交」定位历史根，与条数无关。
   - **多个根提交时取时间最早的那个**（`rev-list` 按拓扑序输出、不按时间排序，取「第一条」会随机得到较晚的根）。
   - **根提交时间每次都重新探测**（不读缓存）：它与 HEAD 打包在同一次快照里，零额外进程开销；而「读缓存优先」会把旧版写错的 `firstCommit` 永久固化。旧库里的错值会在下次分析时**自动纠正**。
2. `HEAD oid` 未变 → **直接读内存缓存中的项目汇总行返回**，不再 `ls-files`、不再 `statSync`。
3. `HEAD` 变了 → `git ls-files` + 逐文件 `statSync`，只对 `(mtime, size)` 变化的文件读内容（**刻意不用 `git status` 变更集**，原因见下）。
4. 存储不可用（读取/写入失败）→ 全量扫，**功能不降级**，只是回到改造前的速度。

**错误语义：只有「空仓库」算正常空结果**

`getRepoLifecycle` **只把「空仓库」当作合法的空数据**，其余任何 git 故障（非仓库、超时、`index.lock`、git 不可用、权限）都**抛出**，由调用方计入失败项目。

早期实现用 `.catch(() => "")` 把两类都压成空快照，下游据此返回「0 行 0 文件」并**计为成功**——一次瞬时 git 故障就被静默展示成「这个项目没有代码」，既不报错也无从排查。

区分**零额外调用**：`GitExecutor` 已把 stderr 拼进错误 message，复用既有的 `classifyFetchFailure` 判定 `noCommits`（匹配 `does not have any commits yet` / `no commits yet`）即可，不需要 `rev-parse --verify HEAD` 那种多一次进程启动的做法。该语义由 `managers/ReportOps.lifecycle.spec.ts` 用真实 git 仓库锁定（空仓库→正常返回；非仓库/路径不存在→抛错）。

**失效判据：`HEAD oid` + 仓库身份 `repoId`（均为零额外 git 调用）**

早期版本用 `git rev-parse --absolute-git-dir` 拿 gitdir 作判据，每项目多一次 ~300ms 的进程启动——这正是本轮优化要去掉的开销。但**只用 `HEAD oid` 是不安全的**：

> clone / 模板复制出的两个仓库**初始 commit 完全相同**。此时把项目路径改指向另一份克隆，`headOid` 一致会命中缓存，返回**旧仓库的行数**（文件集合与行数都可能不同）——一个静默的数据错误。

故补一个**纯 fs 探测**的仓库身份 `repoId`（`resolveRepoIdentity`）：比较 `.git` 的规范化绝对路径，不需要任何 git 进程。

| 布局 | 身份取值 |
|------|----------|
| 普通仓库 | `git:<root>/.git` |
| worktree / submodule（`.git` 是文件） | `git:<解析后的 gitdir>`（各 worktree 路径不同，故正确区分） |
| 无 `.git` | `dir:<root>`（仍能区分不同目录） |

旧数据兼容：JSON 槽内的项目记录缺少 `repoId` 时按空串处理 → 判据不匹配 → 该项目重算一次并回填（无需任何 schema 迁移）。

**为什么最终不用 `git status` 变更集**（有过一版自适应方案，已回退）：

| 判据 | 成本 |
|------|------|
| `git status --porcelain -z -uno` | 固定 ≈ 220 ms（进程启动）+ 扫描，一次搞定 |
| 逐文件 `statSync` | ≈ 93 µs/文件（2000 文件 ≈ 190 ms，2 万文件 ≈ 2 s） |

纯**性能**上看，约 2400 文件是盈亏平衡点。但**正确性上它不可用**：本方法只在「HEAD 已变化」时进入，而 `git status` 比较的是「工作区 vs index」，**看不见 index 自身的变化**：

- **切分支**（`checkout` / `switch` / `restore`）：文件内容变了、index 同步更新 → `git status` 报「干净」→ 变更集为空 → 全部文件沿用旧行数
- 外部 `git add` / `git reset --hard` / `stash`：同理

切分支是日常操作，且正好全部落在「HEAD 变了」这条路径上。故这里**一律逐文件 `statSync`**——它本身就能发现内容变化。该风险由 `managers/lineScan.spec.ts` 的「切分支后内容变化必须被 stat 判据发现」用例锁定（并保留一条对照用例，演示空变更集会如何沿用旧行数）。`GIT_STATUS_CHANGE_THRESHOLD` 与变更集分支保留但**生产路径不使用**，供将来在「确认 index 未动」的场景复用。

**正确性论证**：`(mtimeMs, size)` 相同即视为文件未变。这是 git 自身（index 的 stat 信息）与 rsync / make 采用的同一判据；唯一已知例外是「内容变了但 mtime 与大小被刻意还原」，正常开发/构建流程不会出现。该判据由 `managers/lineScan.spec.ts` 用真实临时目录 + 真实 fs 逐条验证（含等长内容替换、子目录、超限文件、缺失文件、符号链接、变更集两模式）。

### 批量分析的并发调度（`useCommitAnalysis.runCore` + `GitExecutor`）

`runCore` 对全部项目抓取数据，原先用 `Promise.allSettled` 一把梭。三处调整：

1. **默认并发 3 → 10**（`DEFAULT_GIT_CONCURRENCY`）。git 调用耗时的绝对主体是子进程创建，CPU 占用低、以 IO 等待为主，故并发是直接杠杆。真机实测（同仓库跑 30 次 `git log -n1`）：并发 3 → 4.48s，6 → 3.82s，**10 → 3.35s（0.75x）**，12 → 3.52s，16 → 3.83s。该环境下 **10 是拐点**，故默认值取 10。⚠️ 该结论依赖「单次 git ≈ 290ms 且 CPU 有一定占比」的前提，**不同机器拐点会移动**，详见下方「并发上限与环境相关性」。
2. **项目级并发池**（`poolProcess`，并发度 = `getGitConcurrency()`）替代 `Promise.allSettled`。原写法下 N 个项目同时起跑、每项目内部再串行发 2~3 次 git，瞬时排队可达 2N，而 executor 池只有 10 路 → 队列过深、长尾明显。限流后每个项目的 git 调用几乎立即拿到槽位。
3. **失败隔离保持在项目级**：`poolProcess` 里单项目 `try/catch` 后记录失败明细，等价原 `allSettled` 语义；结果按 `targets` 下标回填（池是乱序完成的），保证排行顺序与项目配置一致、不抖动。

> **老用户如何拿到新默认值**：`loadOrDefault()` 是「已保存值优先」，故仅改默认值对已有存储的 3 无效。为此加了**一次性迁移**（`GitPushStorage.migrateGitConcurrency`，在 `init()` 中执行）：
>
> | 存储状态 | 迁移行为 |
> |----------|----------|
> | 标记已存在 | 什么都不做（幂等；用户后续手动改回 3 也不会被覆盖） |
> | 并发键从未写入 | 不写键（新默认 10 自然生效），只落标记 |
> | 值为旧默认 `3` | 提升到 10 并打印提示 |
> | 任意其他值（1/2/4/6/8/10） | 原样保留，只落标记 |
> | **读取失败** | **不落标记**，下次启动重试 |
>
> 最后一行是刻意的：`PluginStorage.load()` 在读取异常时也返回 null，与「键不存在」无法区分。若把异常当成「从未设置」并落标记，迁移会永久跳过且无报错。故新增 `PluginStorage.loadSafe()` 返回判别联合，让迁移能区分两者。
>
> **已知局限**：无法识别「用户主动选了 3」这一种情况（会被当成沿用默认而升到 10）。这是有意的取舍——3 恰是历史默认值，主动选它的概率远低于从未改过；且结果可逆（用户之后在设置面板改回即可，不会反复弹回）。

### 并发上限与环境相关性

**并发不是无条件越高越好**，拐点位置取决于「单次 git 调用里进程创建占多大比重」。

原始实测（无实时扫描的环境，`git log -n1` ≈ 290ms）显示 **12/16 反而回落**
（OS 进程创建争抢 + 磁盘饱和），故当时上限设为 10。

但在装有**实时扫描类安全软件（EDR / 企业杀软）**的机器上，前提被彻底改写：
进程创建被拦截放大到 0.5~1s，此时耗时**几乎全部**是进程创建排队，
更高并发反而线性摊薄总耗时。同一台机器（20 项目并行 `git status --porcelain`，
每档 3 轮取中位数）实测：

| 并发 | `git status` 中位数 | `git log -n1` 中位数 |
|------|--------------------|---------------------|
| 10 | 6711ms | 5861ms |
| 16 | 6174ms（−8%） | 4777ms（−18%） |
| 24 | 5641ms（−16%，但极差 1.3s） | — |

因此 `GIT_CONCURRENCY_MAX` 已放宽到 **16**（取 16 而非 24：24 虽中位数更低但波动明显）。
**默认值仍保持 10 不变** —— 对多数环境仍是较好选择，放宽的只是设置面板可选范围，
给重 I/O / 重进程扫描环境留出调优空间。

> **提示**：若发现 git 调用明显偏慢，先确认是否有安全软件拦截进程创建，
> 再考虑调高并发。单纯提高并发不能解决「单次调用过慢」，只能摊薄其影响。

**几个刻意的设计选择**：

- **扩展名过滤不参与扫描**：被过滤掉的文件同样扫描并缓存，过滤只在 `sumScannedLines` 合计时生效。否则用户切换过滤条件时，未缓存的文件必须重读一遍——过滤开关就成了性能陷阱。
- **整体覆盖写而非逐条 upsert**（`saveProjectStats` 直接替换该项目的汇总 + 文件明细）：仓库文件可能被删除，逐条 upsert 会让已删除文件的旧记录永久残留并计入合计，数字虚高。
- **首末提交时间不缓存「已尝试」标记**：`firstCommit`/`lastCommit` 在空仓库或 git 异常时为空串，但每次分析都会重新探测根提交（与 HEAD 同一次快照，零额外调用），因此不需要额外的「已尝试」列。
- **符号链接记 `null`**：`statSync` 会跟随链接，若跟踪路径指向 `/dev/zero` 或巨大文件，会把靶内容当源码行数读入。故先用 `lstatSync` 判链接，链接不读靶文件（与 `reportMetrics.countFileLines` 刻意不同，后者跟随链接）。
- **项目删除后清理**：`runCore` 末尾调用 `pruneLineStats(当前项目 id 列表)`，删除不在保留集合中的项目，防数据无界增长。
- **降级不静默**：存储不可用时 `getLineStatsStore()` 打 warn 并返回 `null`，`scanProjectLineStats` 立刻走全量路径；参数 `source` 字段（`cache` / `incremental` / `full`）可用于排障。

**性能对比**（30 个项目、每项目数千文件的估算）：

| 阶段 | git 调用/项目 | 30 项目总耗时 |
|------|---------------|---------------|
| 改造前（每次读全部文件 + 4 次 git） | 4 | 数十秒 |
| 本轮优化后（HEAD 未变） | **2** | **≈ 2 × 300ms × 30 / 并发 ≈ 2–4 s** |
| 本轮优化后（HEAD 变了，中小仓库） | 3（+ls-files） | 略高，且只重读变化文件 |

> 槽位命名遵循 [AGENTS.md § 存储规范](../../../AGENTS.md#存储规范强制2026-11-14)：
> 单个 JSON 槽 `git-push-line-stats-store`，内存态为读源，写盘合并串行；插件不使用 SQLite。

### 本地提交索引（`managers/CommitIndex.ts`）

统计慢的根因是「每次进视图 → 对全部项目重跑全量 `git log --numstat`（全历史）」，且结果只落在无法按提交增量的 JSON 缓存里。索引把这部分变成增量：

- **为什么提交索引与行数统计都不是 SQLite**：SQLite 库文件位于思源同步目录，Windows 下连接持有会让同步引擎的 rename 覆盖失败（「读写文件或访问网络权限不足」）。提交索引采用 NDJSON 追加日志（`commits.ndjson` / `files.ndjson` / `filelines.ndjson` + `meta.json`），天然支持崩溃丢尾行自愈；行数统计采用 JSON 槽 `git-push-line-stats-store`（内存态 + 合并写盘），只在分析结束时写一次。
- **数据模型**（每个项目一段，按「提交序号 = `commits.ndjson` 行号」关联）：
  `commits.ndjson`（一提交一行）/ `files.ndjson`（一「提交×文件」一行）/ `filelines.ndjson`（已跟踪文件存量行数）/ `meta.json`（每项目 `rootHash` 判据与游标）
- **命中判据**：`rootHash = "<HEAD oid>:<gitdir 绝对路径>"`。gitdir 参与判据使「换机器 / 换仓库指向同一路径」自然失效重建，避免误用他仓库数据；同时它天然覆盖「切回某个已索引分支」的场景。
- **增量扫描**（`ReportOps.fetchIncremental`）：**不带 `--since`**，改为「扫到已索引提交即停」。
  不带 `--since` 的原因：`--since` 会把边界内已索引的提交重复输出（浪费），且历史重写（amend/rebase）后的旧提交保持原始日期、可能落在 `--since` 之外而被漏掉；而重写过的提交 hash 必然变化，靠 hash 集合去重不会漏。
  取回后在内存索引上按时间范围过滤，语义等价且**范围切换零 git 调用**。
- **崩溃自愈**：两个 NDJSON 分开追加，进程被 kill 时可能出现「提交行写坏、其文件行完好」（残骸引用不存在的提交序号）。加载时统一「丢弃损坏行 + 丢弃孤儿文件行」并裁齐磁盘尾部，代价仅是下次增量重抓这几个尾部提交，远优于整份索引作废。提交行先于文件行落盘，从顺序上消除该类残骸。
- **降级**：索引目录不可写 / Node 不可用 / 任何环节抛错 → 自动回退直接跑 git（`getIndexedCommitLog` 的 `source: "git"`），功能零影响；`indexEnabled=false` 可整体关闭。
- **上限与截断**：单项目提交数超过 `indexMaxCommits` 或单次扫描超过 20000 条时标记 `complete=false`，该仓库不再使用「切回老分支」捷径，并按需重建。
  截断项目的 `sinceCoveredDays` **沿用旧值**（决策集中在 `managers/indexCoverage.ts` 并有 16 条单测）——
  否则每次刷新都会从历史根重扫，正是本方案要消除的开销。
- **多设备**：索引以 `resolveValidPath(project)` 解析出的当前设备路径为准，跨设备天然重建。

**统计读取侧的其他收敛**：报告的文件存在性过滤改用目录级 `readdirSync` 缓存（原为每个排名文件一次 `statSync`，且每次都重复 `resolveValidPath`）；热点榜仍只对最终 Top N 读取 `loc`。

### 如何确认索引生效

「感觉变快了」不可靠。以下四种方式按可量化程度从高到低排列：

**① 控制台日志（最直接）**

每次索引调用都会打印一行，`source=index` 且 `新扫描=0` 即表示**完全没有跑 `git log`**：

```
[gitPush][索引] my-project source=index 耗时=42ms 返回=180 条 新扫描=0 条 索引总量=3742 条
[gitPush][索引] my-project filelines=hit 耗时=3ms 文件数=412
```

对照关系：

| 日志 | 含义 | 期望 |
|---|---|---|
| `source=index` `新扫描=0` | 完全复用索引 | 第二次起进报告视图应为此值，耗时通常 < 100ms |
| `source=incremental` `新扫描=N` | 补抓了 N 条新提交 | 你在该项目提交过代码后应出现，N 等于新增提交数 |
| `source=git` | 索引不可用，回退全量扫描 | 只在索引被关闭/目录不可写时出现 |
| `source=git(fallback)` | 索引环节抛错后回退 | 伴随 `[gitPush] 索引路径失败…` 告警，需排查 |
| `filelines=hit` / `=scan` | 存量行数复用 / 重算 | 同一 HEAD 下重复分析应为 `hit` |

若改造前是 2~10s 而现在是几十毫秒，且日志显示 `source=index`，索引即已生效。

**② 磁盘产物**

索引落盘后可直接查看（路径在设置弹窗「本地提交索引」处展示，也可自行拼接）：

```
<工作空间>/data/storage/petal/siyuan-plugin-vite-vue-sn/git-push-index/
├── commits.ndjson      # 一行一个提交（行号即提交序号）
├── files.ndjson        # 一行一个「提交×文件」变更
├── filelines.ndjson    # 已跟踪文件存量行数
└── meta.json           # 每项目 rootHash（HEAD oid + gitdir）与覆盖范围
```

`wc -l commits.ndjson` 的条数应约等于该仓库的提交总数（受 `git-push-index-max-commits` 限制）。
文件不存在 = 索引从未建立（检查索引开关或索引目录是否可写）。

**③ 设置弹窗状态**

设置弹窗「常规」分区 → 「本地提交索引」→「查看状态」，显示已索引项目数与提交总数。
打开弹窗会自动查询一次，无需手动点击。此处也提供「重建索引」。

**④ 进程观察（辅助）**

改造前每次进报告视图必然拉起 1~N 个 `git log --numstat` 子进程；索引命中时该项目**不产生任何 git 子进程**。
用任务管理器/Process Explorer 观察 `git.exe` 的出现次数即可旁证（注意 `rev-parse HEAD` 仍会执行一次，用于校验 HEAD 是否变化——这是索引命中判据本身的开销）。

**反向验证（确认索引确实省了事）**

关闭索引（`git-push-index-enabled=false`，或临时把索引目录改名）后重进报告视图：
日志应变为 `source=git` 且耗时应回到改造前的量级。两者对比即索引的净收益。



- 纯逻辑用例与被测源码同目录、命名 `*.spec.ts`；**会真实拉起 git 子进程**的用例命名 `*.git.spec.ts`（已在 `vitest.config.ts` 说明用途）。
- 被测模块必须可在 Node 环境加载：`siyuan` 包的 `exports` 字段在 node 条件下不可解析，**任何值导入都会让相关单测整体失败**。
  故纯类型/纯常量统一从具体模块直连（`../types/storage`、`../types/report`、`../types/meta`），不走 `types/index.ts` 桶。
  校验工具：`node scripts/check-module-purity.mjs <入口文件...>`（报告可达的运行时 siyuan 依赖及其引入路径）。
- git 用例通过 `GIT_CONFIG_GLOBAL`/`GIT_CONFIG_SYSTEM` 指向空文件 + 固定 `TZ`/`LC_ALL` 隔离开发机配置，避免结果随机器漂移。
