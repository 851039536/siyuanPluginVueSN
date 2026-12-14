# globalRelations 复审报告（2026-12-14）

> 本文件为**复审**，已整篇替换 2026-11 的旧版报告（旧版基于重构前代码，行号与结论均已失效）。
> 复审对象：`src/features/globalRelations/`（14 文件）+ 其依赖的 `@/api` 反链接口。

## 一、结论摘要

| 维度 | 结论 |
|---|---|
| 注册链条（8 步） | ✅ 完整（`features/index.ts` 导出 + `_Registered`、`config.ts`、`DESTROYABLE_KEYS`、`settings.ts`、i18n 分片、`kit/icons.ts`） |
| 实例挂载与销毁 | ✅ `register` 内自挂载 + `destroy()`，符合强制模式 |
| 统一入口 | ✅ SQL 走 `@/api`、Modal 走 `createModalVueApp`、跳转走 `openBlock`、无直接 `fetch` |
| **数据语义** | ❌→✅ 双向关系被拆成两行、统计按行计（本轮已收敛为「文档对」模型） |
| **错误处理** | ❌→✅ `sql()` 吞错导致 SQL 失败渲染成「未找到关系」（本轮改 `sqlOrThrow`） |
| **服务端保护** | ❌→✅ 详情反链无上限、锚文本未去重（本轮加上限 + DISTINCT + 截断提示） |
| **无障碍/组件规范** | ❌→✅ `<div @click>` 行 + 嵌套 `<span @click.stop>`（本轮改为共享 `Button`） |
| 上轮 REVIEW 的 P0/P1 | ✅ 全部已闭环（缺 README、Token 误判、自建按钮/徽标/加载态、`openDoc` 重复、`detailsFailed` 空态误判） |

本轮共修复 9 项缺陷（3 × P0、3 × P1、3 × P2），并附带 3 项加固（刷新竞态、常量同源、纯函数可测）；未发现安全漏洞（SQL 拼接已有 `escapeSql` + `limit` 钳制）。

## 二、取证方法

1. **内核源码**：SiYuan `v3.9.0`（与本机内核 `GET /api/system/version` 返回 `3.9.0` 一致）
   - `kernel/api/ref.go` — `getBacklink2` 请求/返回契约
   - `kernel/sql/block_ref.go` — `Ref` 结构体字段（`DefBlockRootID` / `RootID` / `Content` / `Markdown` / `Type`）
2. **本机数据库**：`E:\siyuan2\temp\siyuan.db` 以 `sqlite3 -readonly` 只读查询（`.schema refs`、聚合 SQL，见附录）。
3. **仓库强制规则**：`AGENTS.md`（统一入口 / 共享组件 / 8 步注册 / README）、`AGENTS_STYLE.md`（按钮交互与无障碍）。
4. **交叉验证**：`src/features/docNavigation/types/storage.ts` 对同一 API 的既有用法（`getBacklink2` 条目按文档维度合并去重）。

## 三、refs 表语义审查

实测 DDL 与数据（本机库）：

```
REFS 495 行（引用总数） → 自引用 1 行 → 跨文档 494 行
有向跨文档对 395 个 → 合并反向边后 无向文档对 393 个（其中双向 2 对）
再按「两端文档仍在 blocks」过滤（列表 JOIN blocks 口径）→ 可见 357 对 / 412 条引用 / 涉及文档 392
def_block_root_id 为空 82 行；与 blocks JOIN 失败 82 行（悬空引用）
refs.type 全部为 textmark；refs.content 为 JSON 的比例 0
```

| 项 | 审查结论 |
|---|---|
| 文档级聚合口径 | ✅ `root_id` / `def_block_root_id` 均为文档块 ID，按文档对聚合与思源「文档级关系」语义一致 |
| 文档标题 | ✅ 文档块（`type='d'`）标题在 `blocks.content`，`name` 为空、路径在 `hpath`；原查询取值正确 |
| 自引用 | ✅ 原 `WHERE root_id != def_block_root_id` 已排除（实测 1 行） |
| 悬空引用 | ⚠️ 靠 `JOIN blocks` 静默丢弃（实测 82 行，导致 393 个无向对中 36 对不可见）；属可接受取舍，已在 README「口径与边界」写明；统计 SQL 本轮同步加同一过滤，避免卡片 393 / 列表 357 的错位 |
| `refs.type` | ⚠️ 原查询未过滤，当前库全部 `textmark`；口径等同思源反链面板（引用 + 嵌入一并计入），已在 README 写明「如需按形态拆分需先实测 type」 |
| `refs.content` | ✅ 为锚文本明文（含自定义锚文本，如 `筛选数据`）；`parseAnchorText` 的 JSON 分支为防御性兼容，保留并有单测 |
| 索引 | ✅ `idx_refs_def_block_root_id` 存在，原 `EXISTS` 相关子查询并非全表扫描；新写法单次聚合，顺带消除该疑虑 |

## 四、getBacklink2 API 审查

v3.9.0 契约（`kernel/api/ref.go`）：

- 请求字段：`id`、`k`、`mk`、`sort`、`mSort`、`knownRevision`、`notebook`、`includeMentions`、`includeBacklinks`、`containChildren`、`sourceFilter`
- 返回字段：`backlinks`、`backmentions`、`linkRefsCount`、`mentionsCount`、`k`、`mk`、`box`、`revision`

| 项 | 审查结论 |
|---|---|
| 调用方式 | ✅ `@/api.getBacklink()` 只发 `{id, k:"", mk:"", sort:"0", mSort:"0"}`（兼容最小集，`minAppVersion` 2.10.14 同样支持），未使用 3.x 新增参数，保持向后兼容 |
| 返回结构 | ✅ `IGetBacklinkResponse` 只声明 `backlinks`/`backmentions`（其余字段不用）——与「详情只取文档列表」一致 |
| 失败语义 | ❌→✅ 原 `getBacklinkDocs()` 内部吞错返回 `[]`，详情把「请求失败」显示成「无反链」。现抽出 `mergeBacklinkDocs()`，功能侧先判 `getBacklink()` 的 `null` 再合并，真正失败走 `loadDetailFailed` |
| 口径混用 | ❌→✅ 列表只含 `refs`（无提及），详情却合并 `backmentions`，原文案「反向链接文档」与列表 `refCount` 不对账 → 文案改为「反链/提及文档」（zh/en 同步） |
| 无上限 | ❌→✅ 原调用不传 limit，高被引文档会一次性渲染全部反链 → 现上限 20 并显示截断提示 |

**官方 `/api/graph/getGraph`（全局关系图）评估：不采用。**
理由：该接口返回全库图节点/边，无「方向」「分方向引用计数」「文档对唯一定位」语义，且无法按需截断；本功能需要方向判定 + 双向识别 + 分方向详情，直接聚合 `refs` 更贴语义、代价更低。（如后续需要可视化图谱，可作为独立功能的候选数据源。）

## 五、缺陷清单（本轮）

| # | 级别 | 现象 | 根因/证据 | 修法 | 状态 |
|---|---|---|---|---|---|
| 1 | **P0** | SQL 失败时面板显示「未找到文档关系」 | `api.ts:20-28` `request()` catch→`null`；`sql()` 返回值被判 `Array.isArray` 后当空结果 | 改用 `sqlOrThrow()`，错误写入 `error` 渲染错误态 | ✅ 已修 |
| 2 | **P0** | 双向关系显示两行、「双向关系」卡片是对数的 2 倍 | `GROUP BY root_id, def_block_root_id` 按有向对聚合 + `EXISTS` 标记双向；实测 2 对 ↔ 4 行（旧卡片 359 / 4 / 355） | 聚合改为无向文档对（`CASE` 规范序 + `aToB/bToA` 双向计数），一行一对，箭头改环形 `repeat` | ✅ 已修 |
| 3 | **P0** | 统计受 500 行截断影响 | 统计由 `rows` 前端计算（`computed`），`rows` 已被截断 | 新增独立统计聚合 SQL（与列表同一套 `JOIN blocks` 有效性过滤），与列表并行；`GlobalRelationStats` 单独返回 | ✅ 已修 |
| 4 | **P1** | 详情反链无上限 | `getBacklinkDocs(row.targetId)` 未传 limit | `mergeBacklinkDocs` + 上限 20 + 截断提示 | ✅ 已修 |
| 5 | **P1** | 行/文档名/反链条目可点击但键盘不可达，且可点击区域嵌套 | `RelationRow.vue` 用 `<div @click>` 包 `<span @click.stop>` | 行改纯布局；文档名、展开箭头、反链条目全部改共享 `Button`；箭头带 `aria-expanded` / `aria-controls` | ✅ 已修 |
| 6 | **P1** | 详情失败与空态不可区分 | 同 #4 的吞错路径 | `getBacklink()` 判 `null` 抛错，仅 catch 置 `detailsFailed` | ✅ 已修 |
| 7 | **P2** | 截断文案硬编码 500 | `i18n.truncatedHint` 写死数字 | 文案改 `{max}` 占位，由 `MAX_RELATION_ROWS` 替换；锚文本/反链同样占位 | ✅ 已修 |
| 8 | **P2** | 并列引用数时截断边界不确定 | `ORDER BY refCount DESC, sourceName ASC` 缺 target 次序 | 追加 `aName`/`bName` 次序 | ✅ 已修 |
| 9 | **P2** | 锚文本未去重 | `SELECT content ... LIMIT 50` 无 `DISTINCT` | `SELECT DISTINCT content`，取 `LIMIT 51` 判截断 | ✅ 已修 |

### 附带加固（非缺陷，但顺手收敛）

- **刷新竞态**：`refresh()` 加 `requestSeq` 守卫，连点刷新时旧响应不再写入状态。
- **常量同源**：详情上限（50 / 20）集中在 `utils.ts`，模板截断提示与数据层共用同一常量，避免文案漂移。
- **纯函数可测**：行归一（`mapRelationRow`）、展示方向（`resolveRelationDisplay`）、统计归一（`mapRelationStats`）、截断切片（`sliceWithTruncation`）下沉 `utils.ts`，`utils.spec.ts` 覆盖 26 例（含 SQLite 松散类型、缺字段、边界上限）。

## 六、上轮 REVIEW 结论复核

上轮报告提出的 P0/P1 逐条核对，**均已闭环**：

| 上轮项 | 复核结果 |
|---|---|
| 缺 `README.md` | ✅ 已有（本轮按文档对模型重写） |
| 7 个自定义 Token 误判 | ✅ `index.scss` 已改用 `$s-px*` / `$r-px3` 等真源 Token |
| 自建按钮/徽标/加载态/搜索框 | ✅ 已统一为 `Button` / `Tag` / `Loader` / `Input` |
| `openDoc` 7 处重复 | ✅ 已收敛 `@/utils/domUtils.openBlock` |
| `detailsFailed` 空结果误判 | ✅ 仅在 catch 置位，空态由 `noAnchorText` / `noBacklinkDocs` 承载（本轮继续保持） |
| `parseAnchorText` 无测试 | ✅ 已有 `utils.spec.ts`（本轮扩充） |
| `index.vue` 超 300 行 | ✅ 当前 178 行，统计/行/详情均已拆子组件 |

## 七、修复后行为与验收

**本机库期望值**（`siyuan.db` 实测）：

| 指标 | 旧实现 | 新实现 |
|---|---|---|
| 关系总数卡片 | 359（按有向行，含双向两条） | **357**（按可见文档对） |
| 涉及文档卡片 | 392 | **392**（口径不变，改由统计 SQL 直出） |
| 双向关系卡片 | 4（行） | **2**（对） |
| 单向关系卡片 | 355 | **355** |
| 双向行显示 | 2 行（A→B、B→A） | **1 行**（A ↔ B，两段详情） |

手动验收清单：

1. 打开面板四张卡与上述数值一致（357 / 392 / 2 / 355）；「双向」筛选中行数与双向卡片一致。
2. 双向行只出现一次、箭头为环形；展开后两段标题分别为 `A → B` / `B → A`，两段 `引用 N` 之和 = 行上 `引用 N`。
3. 纯键盘：Tab 可依次到达左右文档名与展开箭头；Enter 打开文档/展开收起；`aria-expanded` 同步。
4. 搜索任一侧标题或路径均可命中；「单向」筛选不出现双向行。
5. SQL 失败（可临时改错语句验证）显示错误信息而非「未找到」。

## 八、残留风险与后续建议

| 风险 | 说明 | 建议 |
|---|---|---|
| 两次全表聚合 | 列表 + 统计各扫一遍 `refs`，换取统计不受截断影响 | 10 万级 refs 预计百毫秒量级；若出现卡顿，改为单查询 + 前端派生（代价：截断时统计失真）或加短 TTL 内存缓存 |
| 提及口径 | 列表无提及、详情含提及 | 已在文案区分；若需「提及」进入主列表，需另接全文检索/提及索引，属新功能 |
| `refs.type` 未区分 | 嵌入块等形态一并计入 | 在含嵌入块的库实测 `type` 取值后再决定是否拆分/标注 |
| 无实时刷新 | 数据变更需手动刷新 | 可后续监听 `ws` 事件（如 `refs` 更新）做失效标记 |
| Modal 外壳无 Esc/焦点陷阱 | `createModalVueApp` 全项目共用外壳的既有行为 | 属全局改造，不在本功能范围 |
| 跨笔记本混合 | 未按 `box` 过滤或分组 | 有需求可加「笔记本」筛选（数据层已具备 `box` 字段） |

## 附录：实测 SQL 与结果（2026-12-14）

```sql
-- 1) 数据规模
SELECT count(*) FROM refs;                                  -- 495
SELECT count(*) FROM refs WHERE root_id = def_block_root_id; -- 1（自引用）
SELECT count(*) FROM refs WHERE def_block_root_id = '';      -- 82（悬空）
SELECT type, count(*) FROM refs GROUP BY type;               -- textmark 495
SELECT count(*) FROM refs WHERE content LIKE '{%' OR content LIKE '[%'; -- 0（无 JSON 锚文本）
SELECT count(DISTINCT content) FROM refs;                    -- 锚文本均为明文

-- 2) 有向对 → 无向对
WITH p AS (
  SELECT root_id s, def_block_root_id t, count(*) c
  FROM refs WHERE root_id <> def_block_root_id GROUP BY 1, 2
)
SELECT count(*) AS directed_pairs,   -- 395
       sum(c)  AS total_refs,        -- 494
       sum(CASE WHEN EXISTS (SELECT 1 FROM p q WHERE q.s = p.t AND q.t = p.s)
                THEN 1 ELSE 0 END) AS rows_with_reverse   -- 4 ⇒ 双向 2 对
FROM p;

-- 3) 无向对 + blocks 有效性过滤（= 面板口径）
WITH pairs AS (
  SELECT CASE WHEN root_id < def_block_root_id THEN root_id ELSE def_block_root_id END AS aId,
         CASE WHEN root_id < def_block_root_id THEN def_block_root_id ELSE root_id END AS bId,
         CASE WHEN root_id < def_block_root_id THEN 1 ELSE 0 END AS ab
  FROM refs WHERE root_id <> def_block_root_id
),
agg AS (SELECT aId, bId, SUM(ab) AS aToB, SUM(1 - ab) AS bToA FROM pairs GROUP BY aId, bId),
valid AS (
  SELECT agg.* FROM agg
  JOIN blocks ba ON ba.id = agg.aId
  JOIN blocks bb ON bb.id = agg.bId
)
SELECT count(*)                        AS visible_pairs,   -- 357
       sum(aToB + bToA)                AS visible_refs,    -- 412
       sum(CASE WHEN aToB > 0 AND bToA > 0 THEN 1 ELSE 0 END) AS bidirectional,  -- 2
       (SELECT count(*) FROM (SELECT aId AS id FROM valid UNION SELECT bId AS id FROM valid)) AS docs -- 392
FROM valid;

-- 4) 索引
SELECT name FROM pragma_index_list('refs');  -- idx_refs_def_block_id / _def_block_root_id / _box_docpath
```
