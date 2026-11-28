# gitPush 分叉处置能力扩展计划

> 状态：活跃计划（完成后归档至 `docs/completed/`）｜创建 2026-11-28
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
| 推送前预检 | [RemoteOps.preflightPush](../src/features/gitPush/managers/RemoteOps.ts#L686-L751)：`ls-remote` 比对远程 sha 与本地跟踪 ref，得出 `moved` | 只区分「动了/没动」，不分「落后 / 分叉」 |
| 预检命中后的动作 | [index.vue handlePushToAll](../src/features/gitPush/index.vue#L1983-L2015)：确认框 → `pullThenPush` → 普通 `pull` | 分叉时普通 pull 必然 non-fast-forward 失败，流程死在这里 |
| 判断拉取 | [SmartPullOps](../src/features/gitPush/managers/SmartPullOps.ts#L150-L167)：`rev-list --cherry-pick --right-only --count ref...HEAD` 按 patch-id 判「独有提交」 | 多提交压成一条时 patch-id 互不相等 → 判为 3 个独有提交 → 中止，不动仓库 |
| 失败诊断 | [pipelineDiagnosis](../src/features/gitPush/utils/pipelineDiagnosis.ts#L77-L82)：`nonFastForward` 规则 | 只有文案提示，没有可执行动作 |
| 强制推送 | [RemoteOps.tryRemoteOp](../src/features/gitPush/managers/RemoteOps.ts#L200-L208)：`push --force-with-lease` | 已是安全实现，但入口与「安全处置」并列呈现，用户难判断何时该用 |
| 一致性分析 | [useConsistencyAudit](../src/features/gitPush/composables/useConsistencyAudit.ts)：批量比对本地/远程分支的领先、落后、分叉 | 只读分析，处置仍需手工 |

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
- 不覆盖 rebase / cherry-pick 历史重写的通用规划（已有 [HistoryRewriter](../src/features/gitPush/managers/HistoryRewriter.ts) 负责）。

## 5. 方案

### E1 树等价判据（核心，风险最低）

**判据**：在 [SmartPullOps](../src/features/gitPush/managers/SmartPullOps.ts) 第 4 步（ahead/behind 已判定、`ahead > 0 && behind > 0`）之后、第 5 步 patch-id 之前，追加：

```
git rev-parse <ref>^{tree}
git rev-parse HEAD^{tree}
```

两者相等 ⇒ 判定为「内容等价、仅历史分叉」。fetch 已完成，对象本地齐全，无需额外网络。

**处置**（两种，均不产生冲突；**默认合并**，已确认）：
- `A 合并`（默认）：`git merge --no-ff --no-edit <ref>`，结果 tree 与双方相同，保留双方提交记录（本次 sn-player 用的就是这条）。
- `B 对齐`（次选，二次确认）：`git reset --hard <ref>`，与现有「判断拉取」终态一致，丢弃本地提交记录但代码零变化。

**接口变更**：`RemoteOpResult` 增加可选标记（名称待定，建议 `equivalence?: "tree" | "patch"`），供 UI 文案区分「远端已包含旧副本」与「内容完全一致」。

**UI**：`index.vue` 的判断拉取确认框改为按结论分支：树等价 → 二选一（合并 / 对齐）；patch-id 等价 → 维持现有「对齐（不可找回提交记录）」二次确认。

**测试**：在 [smartPull.git.spec.ts](../src/features/gitPush/managers/smartPull.git.spec.ts) 追加真实仓库用例——远端把 3 条提交压成 1 条（`git merge --squash` 或 filter 重写），断言识别为树等价且合并/对齐后 `git diff` 为空。

### E2 预检分叉分类 + 可执行处置

**分类**：`PushPreflightRemote` 增加 `relation: "behind" | "diverged" | "moved" | "unknown"`。
- 远程 sha 已在本地对象库 → 用 `git rev-list --count` 判早晚关系（本地池，无网络）。
- 对象不在本地（远程刚被推进）→ 保持 `moved`，按现状降级为「先拉取」。
- 分叉且本地对象可判时，顺带复用 E1 的树比较，标记 `equivalent: true`。

**动作**：`index.vue` 的预检确认框从「先拉取再推送」单按钮，改为三分支：
1. 合并远端后推送（`merge --no-ff` → push）。
2. 判断拉取 / 对齐后推送（树等价时标注「内容无损，丢弃本地提交记录」）。
3. 强制推送（`--force-with-lease`，二次确认）；树等价时降级为次选并附「会改写远端历史」。

**多平台收敛**：`preflightInFlight` 的并发抑制保持；提示只弹一次，文案汇总所有 `moved / diverged` 的远端名（现状已汇总，保留）。

**测试**：新增 `pushPreflight.diverged.git.spec.ts`（真实仓库），覆盖 behind / diverged / 树等价 diverged / 远程对象缺失四类分类结果。

### E3 推送后逐端校验

**行为**：`pushToAll` 成功后，对每个已配置远端 `ls-remote --heads <remote> refs/heads/<branch>`，比对是否等于本地 HEAD。
- 未追平的端单独列出，提供「只重推失败端」（复用 `tryRemoteOp` 单端路径）。
- 结果写入操作流水线（[pipelineGraph](../src/features/gitPush/utils/pipelineGraph.ts)），后续复用一致性分析的数据形态。

**约束**：校验失败（网络）不得把整次推送标成失败，只标注「未确认」。

## 6. 双端同步约束（插件版 ↔ 桌面版）

两套实现同源，`src/features/gitPush/` 结构一致。实测（2026-11-28）：

- `managers/SmartPullOps.ts` 两端**逐字节相同**（SHA256 `9CB5060C…73CF4D`）。
- 桌面版领先 3 个实现文件：`IndexedCommitLogOps.ts`、`LineStatsScanOps.ts`、`ProjectTransferOps.ts`；另有 4 个 `.git.spec.ts` 测试文件只在桌面版。
- 插件版没有反向独有的文件。

**同步规则（写入实施约定）**
1. 一致性口径（已确认）：**与 `E:\demo\desktop\git-desk` 功能一致**，不以产品版本号相同为验收（插件 `3.0.0` 与桌面 `0.1.0` 各自演进）。
2. E1–E3 的改动**先落桌面版**，通过测试后按文件原样复制到插件版，只允许改两类差异：`@/` 路径别名、`siyuan` 相关 import。
3. 每批改动完成后用哈希比对确认两端一致：
   ```powershell
   $files = "SmartPullOps.ts","RemoteOps.ts","GitPushManager.ts","pipelineDiagnosis.ts"
   foreach ($f in $files) {
     Get-FileHash "E:\demo\desktop\git-desk\src\renderer\src\features\gitPush\managers\$f"
     Get-FileHash "e:\demo\plugin\siyuanPluginVueSN\src\features\gitPush\managers\$f"
   }
   ```
4. 桌面版领先的 3 个实现文件（`IndexedCommitLogOps.ts`、`LineStatsScanOps.ts`、`ProjectTransferOps.ts`）按「功能一致」口径**纳入回移植范围**，但排在 E1–E3 之后单独成批，不与分叉处置混做。
5. 插件侧发布版本号维持现状：`package.json` / `plugin.json` / `dist/plugin.json` 三处同步（当前均 `3.0.0`），与本次能力扩展解耦。

## 7. 实施顺序

| 批次 | 内容 | 交付判据 |
|---|---|---|
| 1 | E1：树等价判据 + 默认合并 / 次选对齐 + 用例 | sn-player 这类仓库在插件里一次操作即可合并或对齐 |
| 2 | E2：预检分类 + 三分支动作 | 推送前即给出正确处置建议，不再依赖失败诊断 |
| 3 | E3：推后逐端校验 + 只重推失败端 | 四端推送后能确认每端 sha 是否追平 |
| 4 | 桌面版领先模块回移植（`IndexedCommitLogOps` / `LineStatsScanOps` / `ProjectTransferOps` + 4 个 `.git.spec.ts`） | 两端「功能一致」口径达成，哈希比对通过 |
| 可选 | E4：独立「分叉处置」对话框 | 展示 merge base、双方提交列表、将要执行的命令 |

## 8. 验证清单

插件版：
```powershell
pnpm test          # 含新增 .git.spec.ts（真实仓库回归）
pnpm typecheck
pnpm i18n:verify   # 新增文案键中英对齐
pnpm lint          # 由你本地执行
```
桌面版：`pnpm test`、`pnpm typecheck`。

手工回归（两端各一遍）：用 `sn-player` 的分叉形态（复制一份仓库，本地 3 条 / 远端 1 条，内容相同）验证三条路径：合并、对齐、强制推送（with-lease）。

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

剩余待定：E4（分叉处置对话框）是否立项，待 E1–E3 落地后按实际使用反馈决定。
