# gitPush 分叉处置能力扩展计划

> 状态：**已完成并归档**（2026-11-29）｜创建 2026-11-28
> 结果：批次 1–3（树等价合并 / 预检分类 / 推后逐端校验）与 4a（索引日志、行数统计模块回移植）已落地；4b（项目配置导入）决定不做；E4（分叉处置对话框）保留为可选。
> 范围：仅扩展 `src/features/gitPush/` 内部能力，不新增 feature、不改 `FEATURE_CONFIG` / 设置项 / 图标（无需走 AGENTS.md 的 8 步入册流程）。
> 同步目标：桌面版 `E:\demo\desktop\git-desk`（同源实现）与插件版保持一致。

## 1. 背景：一次真实分叉

`E:\demo\app\sn-player` 出现本地 `master` 领先 3 / 落后 1，四个远端（origin/gitee、github、gitea、cnb）全部停在同一条提交上。实测：

```
git diff b0416a8 85f92a4 --stat   → 空
```

即两侧 25 个文件、+527/−572 完全相同，**远端把同一批改动压成 1 条提交，本地拆成 3 条**。这是「历史分叉但内容零差异」，最终用 `git merge origin/master` 零冲突解决并四端推送。

问题在于：这种情形在 gitPush 里**没有任何一条路径能给出正确处置**，用户只能切到外部 IDE，看到 ↑3↓1 和「强制推送」按钮，被迫在两个高风险选项之间猜。

## 2. 现状盘点

| 能力 | 实现 | 局限（本案例） |
|---|---|---|
| 推送前预检 | [RemoteOps.preflightPush](../../src/features/gitPush/managers/RemoteOps.ts#L686-L751)：`ls-remote` 比对远程 sha 与本地跟踪 ref，得出 `moved` | 只区分「动了/没动」，不分「落后 / 分叉」 |
| 预检命中后的动作 | [index.vue handlePushToAll](../../src/features/gitPush/index.vue#L1983-L2015)：确认框 → `pullThenPush` → 普通 `pull` | 分叉时普通 pull 必然 non-fast-forward 失败，流程死在这里 |
| 判断拉取 | [SmartPullOps](../../src/features/gitPush/managers/SmartPullOps.ts#L150-L167)：`rev-list --cherry-pick --right-only --count ref...HEAD` 按 patch-id 判「独有提交」 | 多提交压成一条时 patch-id 互不相等 → 判为 3 个独有提交 → 中止，不动仓库 |
| 失败诊断 | [pipelineDiagnosis](../../src/features/gitPush/utils/pipelineDiagnosis.ts#L77-L82)：`nonFastForward` 规则 | 只有文案提示，没有可执行动作 |
| 强制推送 | [RemoteOps.tryRemoteOp](../../src/features/gitPush/managers/RemoteOps.ts#L200-L208)：`push --force-with-lease` | 已是安全实现，但入口与「安全处置」并列呈现，用户难判断何时该用 |
| 一致性分析 | [useConsistencyAudit](../../src/features/gitPush/composables/useConsistencyAudit.ts)：批量比对本地/远程分支的领先、落后、分叉 | 只读分析，处置仍需手工 |

结论：**检测到分叉的能力有，判定「分叉是否安全」和「安全地一键处置」的能力没有。**

## 3. 缺陷链

1. `preflightPush` 只产出 `moved`，无法区分 `behind`（该拉）与 `diverged`（该决策）。
2. `handlePushToAll` 对 `moved` 固定走 `pullSingle`，分叉时普通 pull 失败即中断，**不 fallback 到判断拉取，也不提供合并/强推入口**。
3. 判断拉取的唯一判据是 patch-id 等价，覆盖不了「远端压缩/拆分提交」这类**树等价**场景。
4. 推送失败后的 `nonFastForward` 诊断止步于文案，用户被推回外部 IDE。

## 4. 目标与非目标

**目标**
- 识别「树等价」分叉（内容零差异），并把它明确标注为可安全处置。
- 推送前后各给一次决策机会，且每个选项都写明影响面（是否改写历史、是否丢提交记录）。
- 多平台场景只提示一次，处置后逐端校验是否真的追平。

**非目标**
- 不做交互式冲突解决（三方合并编辑器、逐 hunk 取舍）。
- 不改默认推送策略（`--all` / `HEAD` 行为保持不变）。
- 不覆盖 rebase / cherry-pick 历史重写的通用规划（已有 [HistoryRewriter](../../src/features/gitPush/managers/HistoryRewriter.ts) 负责）。

## 5. 方案

### E1 树等价判据（核心，风险最低）

**判据**：在 [SmartPullOps](../../src/features/gitPush/managers/SmartPullOps.ts) 第 4 步（ahead/behind 已判定、`ahead > 0 && behind > 0`）之后、第 5 步 patch-id 之前，追加：

```
git rev-parse <ref>^{tree}
git rev-parse HEAD^{tree}
```

两者相等 ⇒ 判定为「内容等价、仅历史分叉」。fetch 已完成，对象本地齐全，无需额外网络。

**共同祖先前置判定**（实施时补充）：树相等后再执行 `git merge-base HEAD <ref>`；无共同祖先（仓库被重新 init、根提交被改写）不算「历史分叉」——`git merge` 会拒绝 unrelated histories，这类情形继续交给 patch-id 兜底（旧副本则对齐远端）。该分支由回归用例锁定。

**处置**（两种，均不产生冲突；**默认合并**，已确认）：
- `A 合并`（默认，已落地）：`git merge --no-ff --no-edit <ref>`，结果 tree 与双方相同，保留双方提交记录（本次 sn-player 用的就是这条）。
- `B 对齐`（次选，**入口随 E4 落地**）：`git reset --hard <ref>`，丢弃本地提交记录但代码零变化。现状：合并成功的输出会直接给出 `git reset --hard <ref>` 命令；patch-id 兜底路径仍按原逻辑自动对齐。

**接口**：未新增 `RemoteOpResult` 字段——UI 只展示输出文案，标记字段等到 E2 真正消费时再加，避免无用抽象。

**UI**：确认框仍是单按钮（`ConfirmDialog` 仅支持确认/取消），文案改为「内容一致则合并 / 仅旧副本才对齐 / 有独有提交则不动」；进度流水线新增 `mergeRemote` 阶段（「合并远端」），不再借用「对齐远端」标签；把「合并 / 对齐」二选一的交互并入 E4 对话框。

**测试**（已落地，[smartPull.git.spec.ts](../../src/features/gitPush/managers/smartPull.git.spec.ts)）：新增「远端把多条提交压成一条 → 识别树等价并合并」与「旧副本 + 远端新提交 → patch-id 兜底对齐」两条真实仓库用例；原「远端只改写根提交」用例改为断言无共同祖先时仍走对齐。

### E2 预检分叉分类 + 可执行处置

**分类（已落地）**：`PushPreflightRemote` 增加 `relation: "upToDate" | "localAhead" | "behind" | "diverged" | "unknown"`，并在分叉时给出 `equivalent?: boolean`。
- 只在 `moved`（跟踪引用 ≠ 远端 head）时才分类，避免常规推送白白多花本地进程。
- 对象已在本地：`cat-file -e` 判存在性 → `rev-list --left-right --count HEAD...<sha>` 判早晚 → 仅分叉时再 `rev-parse` 比两棵树。
- 对象不在本地（远端刚被推进）→ `unknown`，绝不为了分类在预检里拉包。
- `needsDecision` 口径保持不变（仍由 `moved` 决定），避免改变既有语义与既有用例。

**动作（已落地，受确认弹窗能力约束）**：`ConfirmDialog` 只有「确认/取消」两键，因此改为**按分类选用不同确认文案与执行器**，而不是三键对话框：
1. 全部 `diverged` 且 `equivalent` → `preflightEquivalentBody`（合并并推送）→ `smartPullThenPush`（E1 的 `merge --no-ff`）→ push。
2. 存在 `diverged` 或 `unknown` → `preflightDivergedBody`（判断拉取并推送）→ `smartPullThenPush`（旧副本才对对齐、有独有提交即中止）→ push。
3. 仅 `behind` → 保持原路径「先拉取再推送」（`pullThenPush`）。
4. 全部 `localAhead`（远端被回退）→ 直接推送，不再打扰用户。
- 「强制推送」保持卡片上已有的独立入口（自带二次确认），不并入预检；三键合一的对话框随 E4 落地。

**多平台收敛**：`preflightInFlight` 的并发抑制保持；提示只弹一次，文案汇总所有 `moved`（且非 `localAhead`）的远端名。

**测试（已落地）**：新增 [pushPreflight.classify.git.spec.ts](../../src/features/gitPush/managers/pushPreflight.classify.git.spec.ts)（真实仓库，5 例：behind / 等价分叉 / 非等价分叉 / localAhead / 对象缺失），并在原 [pushPreflight.git.spec.ts](../../src/features/gitPush/managers/pushPreflight.git.spec.ts) 补充 `relation` 断言。

### E3 推送后逐端校验

**行为（已落地）**：`pushToAll` 完成后自动调用 `verifyRemoteHeads`（`ls-remote --heads <remote> refs/heads/<branch>`，默认 5s 超时，不写 refs、不拉包），把每端结论回填到输出条目：
- `synced`：远端 head == 本地 HEAD；
- `mismatch`：远端 head ≠ 本地 HEAD（并发推送、智能跳过判断失误、钩子改写），输出面板出现「只重推未追平的端」按钮，点击只对该平台执行单端推送并重新校验；
- `unconfirmed`：读取失败/超时/分支不存在，只标注「未确认」，**不参与推送成败判定**。
- 只标注本次真正推送成功的条目（失败/跳过条目不叠加校验结论，避免噪音）。
- 未并入操作流水线（lane 状态仍只表达推送本身）：校验结论落在 `PushOutputEntry.verify` 字段与输出面板行，避免为了附加信息改写流水线终态语义。

**约束**：校验失败（网络）不得把整次推送标成失败。

**测试（已落地）**：新增 [verifyRemoteHeads.git.spec.ts](../../src/features/gitPush/managers/verifyRemoteHeads.git.spec.ts)（4 例：synced / mismatch 带远端 sha / 单端不可读不影响其它端 / 项目不存在）。

## 6. 双端同步约束（插件版 ↔ 桌面版）

两套实现同源，`src/features/gitPush/` 结构一致。实测（2026-11-28）：

- `managers/SmartPullOps.ts` 两端**逐字节相同**（SHA256 `9CB5060C…73CF4D`）。
- 桌面版领先 3 个实现文件：`IndexedCommitLogOps.ts`、`LineStatsScanOps.ts`、`ProjectTransferOps.ts`；另有 4 个 `.git.spec.ts` 测试文件只在桌面版。
- 插件版没有反向独有的文件。

**同步规则（写入实施约定）**
1. 一致性口径（已确认）：**与 `E:\demo\desktop\git-desk` 功能一致**，不以产品版本号相同为验收（插件 `3.0.0` 与桌面 `0.1.0` 各自演进）。
2. E1–E3 的改动**先落桌面版**，通过测试后按文件原样复制到插件版，只允许改两类差异：`@/` 路径别名、`siyuan` 相关 import。
3. 每批改动完成后用哈希比对确认两端一致（`GitPushManager.ts` 本就分叉——插件缺 `ProjectTransfer` 等能力，不在哈希验收范围，只核对新增方法的注释与签名）：
   ```powershell
   $files = "managers\SmartPullOps.ts","managers\RemoteOps.ts","types\cardServices.ts"
   foreach ($f in $files) {
     Get-FileHash "E:\demo\desktop\git-desk\src\renderer\src\features\gitPush\$f"
     Get-FileHash "e:\demo\plugin\siyuanPluginVueSN\src\features\gitPush\$f"
   }
   ```
4. 桌面版领先的 3 个实现文件（`IndexedCommitLogOps.ts`、`LineStatsScanOps.ts`、`ProjectTransferOps.ts`）按「功能一致」口径**纳入回移植范围**，但排在 E1–E3 之后单独成批，不与分叉处置混做。
5. 插件侧发布版本号维持现状：`package.json` / `plugin.json` / `dist/plugin.json` 三处同步（当前均 `3.0.0`），与本次能力扩展解耦。

## 6.1 批次 1 实施记录（2026-11-29）

- 改动文件（两端）：`managers/SmartPullOps.ts`（判据 + 合并 + merge-base 守卫）、`managers/smartPull.git.spec.ts`（用例）、`types/pipeline.ts` + `utils/opPipeline.ts` + `utils/stageDocs.ts`（新增 `mergeRemote` 阶段）、`GitPushManager.ts` / `types/cardServices.ts` / `index.vue`（注释）、插件 i18n 分片 `zh_CN/en_US/gitPush.json`、插件 `features/gitPush/README.md`、桌面 `i18n/zh_CN.json`。
- 新增 git 命令：`rev-parse HEAD^{tree} <ref>^{tree}`、`merge-base HEAD <ref>`、`merge --no-ff --no-edit <ref>`，均经 `GitExecutor` 并带 `signal`。
- 新增流水线阶段 `mergeRemote`（文案「合并远端」）：与 `align` 互斥，未执行的一方终态自动记 `skipped`（`opPipeline` 既有收尾逻辑），避免合并在时间线上显示成「对齐远端」。
- 哈希核对：`SmartPullOps.ts`、`smartPull.git.spec.ts`、`RemoteOps.ts`、`types/cardServices.ts`、`types/pipeline.ts`、`utils/opPipeline.ts`、`utils/stageDocs.ts` 两端 `SAME`；`GitPushManager.ts` 为历史分叉（495/148），仅注释同步。
- 验证：桌面 `vitest run opPipeline.spec / stageDocs.spec / smartPull.git.spec` 27/27 通过、`typecheck:web` 通过；插件同名用例 31/31 通过、`typecheck` 通过、`i18n:merge` + `i18n:verify` 通过。
- 偏差：未新增「对齐」入口（取消 E1 的二选一 UI），原因见 §5 E1「UI」；对齐能力并入 E4 对话框。

## 6.2 批次 2 实施记录（2026-11-29）

- 改动文件（两端）：`managers/RemoteOps.ts`（`relation` / `equivalent` 分类 + `classifyRemoteRelation`）、`managers/pushPreflight.git.spec.ts`（补 `relation` 断言）、新增 `managers/pushPreflight.classify.git.spec.ts`、`index.vue`（三路确认分支 + `smartPullThenPush`）、插件 i18n 分片 `zh_CN/en_US/gitPush.json`（6 个新键）、桌面 `i18n/zh_CN.json`。
- 分类成本：每条 `moved` 远程最多 3 次本地进程（`cat-file -e` / `rev-list --left-right --count` / 分叉时 `rev-parse`）；`moved=false` 与 `localAhead` 不做分类，常规推送零额外开销。
- 行为变化：原先「远端被推进 → 先拉取」在分叉时必然 non-fast-forward 死路，现在改为判断拉取（E1 逻辑）后推送；`localAhead` 不再弹确认。
- 哈希核对：`RemoteOps.ts`、两个 preflight spec、`SmartPullOps.ts` 两端 `SAME`。
- 验证：桌面 `pushPreflight.*` 11/11 + 全量 `typecheck:web` 通过；插件同用例 22/22（含 smartPull 11）通过、`typecheck` 通过、`i18n:merge` + `i18n:verify` 通过（5695 leaf keys）。
- 偏差：预检确认仍为两键弹窗（按分类换文案与执行器），三键合一的「合并 / 对齐 / 强推」对话框随 E4 落地；强制推送维持卡片原有独立入口。

## 6.3 批次 3 实施记录（2026-11-29）

- 改动文件（两端）：`managers/RemoteOps.ts`（`verifyRemoteHeads` + `PushVerifyRemote/Result` 类型）、新增 `managers/verifyRemoteHeads.git.spec.ts`、`types/storage.ts`（`PushVerifyState` + `PushOutputEntry.verify`）、`composables/useRemoteProgress.ts`（`annotatePushVerification` / `retryStaleRemotes`）、`composables/useGitOps.ts` + `composables/useGitPush.ts`（暴露）、`types/cardServices.ts`、`components/ListView/OutputPanel.vue`（校验行 + 只重推按钮）、`components/ListView/ProjectCard.vue`（事件接线）、`index.vue`（ops 注入）、插件 i18n 分片 `zh_CN/en_US/gitPush.json`（5 个新键）、桌面 `i18n/zh_CN.json`。
- 时序：推送结果先落面板（不阻塞），校验在后台 `void` 执行后回填 `verify`，失败只写 `unconfirmed`。
- 哈希核对：`RemoteOps.ts`、`verifyRemoteHeads.git.spec.ts`、`types/cardServices.ts` 两端 `SAME`；其余为两端结构差异文件（手工同步同一段代码）。
- 验证：桌面 `verifyRemoteHeads` 4/4 + `typecheck:web` 通过；插件三组用例 15/15 通过、`typecheck` 通过、`i18n:merge` + `i18n:verify` 通过（5700 leaf keys）。
- 偏差：校验结论不进操作流水线 lane 终态（原计划写入 pipeline），改落在输出条目字段与面板行，理由见 §5 E3。

## 6.4 批次 4a 实施记录（2026-11-29）

- 新增（两端同源，哈希一致）：`managers/IndexedCommitLogOps.ts`、`managers/LineStatsScanOps.ts`、`utils/commitLogTime.ts`。
- 插件 `GitPushManager`：`getIndexedCommitLog` / `scanProjectLineStats` 由内联实现改为委托（与桌面版同形），删除私有 `logIndexCall` / `sliceByDays`，清理 7 项失效导入（`buildRootHash` / `rootHashGitDir` / `canSkipScan` / `isIndexComplete` / `nextCoveredDays` / `resolveRepoIdentity` / `scanProjectFileLines` / `sumScannedLines` / `ProjectStatsRecord` / `resolveValidPath`）。
- 回移植测试：`discardFiles.git.spec.ts` 4/4 通过；`GitPushManager.removeProject.spec.ts` **未回移植**——该用例经 `GitPushManager` 拉入运行时 `siyuan`，在插件 vitest 条件下无法解析（`exports` 字段限制），属宿主差异而非功能差异。
- 验证：插件 `typecheck` 通过；`lineScan` 20 + `CommitIndex` 18 + `indexCoverage` 16 = 54 条用例通过。
- 4b 未实施：`ProjectTransferOps` 的**导入**能力需要 `ProjectStore.importProjects` 写路径与导入对话框，属功能开发而非等价搬迁，等你确认范围后再做（插件现状是「只导出、供桌面端导入」）。

## 7. 实施顺序

| 批次 | 内容 | 状态 / 交付判据 |
|---|---|---|
| 1 | E1：树等价判据 + 默认合并 + 用例（次选对齐入口并入 E4） | ✅ 2026-11-29 已完成：两端 11 条真实仓库用例通过，`typecheck` 通过，`i18n:verify` 通过 |
| 2 | E2：预检分类 + 按分类的确认与执行器 | ✅ 2026-11-29 已完成：分类 5 类、三路确认、`localAhead` 免打扰；两端 11/11 用例、typecheck、i18n 通过 |
| 3 | E3：推后逐端校验 + 只重推失败端 | ✅ 2026-11-29 已完成：`synced` / `mismatch` / `unconfirmed` 三态回填输出条目，输出面板提供「只重推未追平的端」；两端 4 例真实仓库用例通过 |
| 4a | 回移植 `IndexedCommitLogOps` / `LineStatsScanOps` / `commitLogTime` + `discardFiles.git.spec.ts` | ✅ 2026-11-29 已完成：三个模块与两端哈希一致，门面改为委托；插件 `typecheck` + 54 条相关用例通过，`discardFiles` 4/4 |
| 4b | 回移植 `ProjectTransferOps`（项目配置**导入**能力：`types/projectTransfer` + 754 行纯函数 + `ProjectStore.importProjects` 写 API + 导入对话框与文案） | ❌ 2026-11-29 决定不做：约 1600+ 行且新增项目写路径，风险高于收益；插件维持「只导出、供桌面端导入」的现状 |
| 可选 | E4：独立「分叉处置」对话框（含「合并 / 对齐」二选一） | 待定：展示 merge base、双方提交列表、将要执行的命令 |

## 8. 验证清单

插件版：
```powershell
pnpm test          # 含新增 .git.spec.ts（真实仓库回归）
pnpm typecheck
pnpm i18n:verify   # 新增文案键中英对齐
pnpm lint          # 由你本地执行
```
桌面版：`pnpm test`、`pnpm typecheck`。

手工回归（两端各一遍）：用 `sn-player` 的分叉形态（复制一份仓库，本地 3 条 / 远端 1 条，内容相同）验证——判断拉取应生成合并提交且 `git diff` 为空；「对齐」目前需按输出提示手动执行 `git reset --hard`，E4 落地后改为界面入口。

## 9. 风险与回滚

| 风险 | 缓解 |
|---|---|
| `reset --hard` 误用丢提交记录 | 保留现有「工作区必须干净 + 未跟踪文件挡路检测」两道闸；树等价分支默认建议「合并」，对齐需二次确认 |
| 预检新增本地 `rev-list` 抬高单次推送耗时 | 每个远端最多 2 次本地进程，且仅在 `moved` 时触发；超时/失败降级为现状 |
| 两端代码漂移 | 每批次做哈希比对；差异只允许 import 层 |
| 推送后校验增加网络往返 | 仅 push 成功后执行，失败只标注「未确认」，不改变推送结果 |

回滚：三批改动彼此独立，可按批次 revert；均不涉及持久化结构变更，无需数据迁移。

## 10. 已确认决议

1. 「版本一致」= 与 `E:\demo\desktop\git-desk` **功能一致**，不以产品版本号相同为验收（2026-11-28 确认）。
2. 树等价分叉**默认合并**（保留双方提交记录），对齐为次选需二次确认（2026-11-28 确认）。
3. 桌面版领先的 3 个实现文件纳入回移植范围，作为批次 4 单独执行（由第 1 条推得）。
4. 4a（`IndexedCommitLogOps` / `LineStatsScanOps` / `commitLogTime`）已完成；**4b（项目配置导入）不做**——风险高（新增项目写路径、1600+ 行、UI 与文案），插件保持「只导出、供桌面端导入」（2026-11-29 确认）。

剩余待定：E4（分叉处置对话框）是否立项，待 E1–E3 与 4a 的实际使用反馈决定。
