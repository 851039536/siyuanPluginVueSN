# 思源同步 S3 检查加速与状态栏实时化 — 问题诊断与实施计划

> **日期**：2026-12-03
> **对象**：`src/features/s3Backup/` 的「思源同步 S3」只读检查、底部状态栏刷新
> **依据**：本机只读实测（SiYuan Kernel 3.8.12，工作区 `G:\Program\siyuan2`）+ 静态代码走查
> **方式**：只读诊断；**本文未修改任何源代码**
> **状态**：待确认。组 1 / 组 2 / 组 3A 已落地，本文聚焦剩余性能与反馈问题

---

## 一、结论摘要

**用户感知的“检查很久才显示”主因不是本地扫描，也不是组 1/组 2 的判定逻辑，而是“云端快照列表”这个 S3 接口在当前 OpenList 端点下极慢；检查流程又把它放在最前面串行等待，且没有客户端超时。**

- 实测 `/api/repo/getCloudRepoSnapshots` **45 秒仍未返回**；内核日志中同类云端阶段耗时 **84.26 秒**。
- 本地部分很快：9051 文件 `walk data` **约 300ms**，`/api/sync/getSyncInfo` **51ms**，`/api/repo/getRepoSnapshots` 也很快。
- SiYuan 的 S3 超时配置为 **300 秒**（`conf.sync.s3.timeout=300`），端点慢时会一直等到超时才报错。
- 检查开始立即清空旧结论，面板结论区随之消失，只剩按钮 loading，看起来像“没反应”。
- 组 3A 只更新**底部状态栏图标**，且只在**思源内核真正同步**时触发；它不会加速面板里的“检查最新状态”。最近一次成功同步是 20:03，之后没有新的同步事件，因此 3A 没有可显示的内容。

**一句话：先解决“云端等待的串行阻塞与无超时”，再谈状态栏实时化。**

---

## 二、实测证据

### 2.1 接口与日志

| 项目 | 实测值 | 说明 |
|---|---|---|
| `/api/sync/getSyncInfo` | 51 ms | 同步状态读取正常，`synced` 为 20:03:35 |
| `/api/repo/getRepoSnapshots` | 快速返回（32 条） | 首条 ID = `repo/refs/latest`，本地快照读取正常 |
| `/api/repo/getCloudRepoSnapshots` | **>45 s 未返回**（curl 超时） | 检查流程的第一处 `await` |
| 内核日志云端阶段 | **84.26 s** | `download data repo phases [index=0.45s, cloud=84.26s, ...]` |
| 内核日志本地遍历 | **300–326 ms** | `walk data [files=9051] cost [...]` |
| 工作区规模 | 9080 文件 / 434.6 MB | 本地枚举约 1.1 s |
| S3 端点根路径 | HTTP 403，211 ms | 网络可达；慢的是对象列表/云端阶段 |
| S3 超时 | 300 s | `s3.timeout=300`，失败反馈最长可能等 5 分钟 |
| 当前同步配置 | provider=2、enabled=true、interval=30 | provider=2 即 S3，组 3A 的 provider 守卫会生效 |

端点：`http://openlistapi.s.3q.hair/`（OpenList 代理），bucket `siyuanData`。

### 2.2 代码链路

```
点击“检查最新状态”
  └─ useNativeSyncCheck.checkNativeSync            src/features/s3Backup/composables/useNativeSyncCheck.ts:192
       ├─ isCheckingNativeSync = true              :193  （期间重复点击直接返回）
       ├─ nativeSyncCheckResult.value = null       :244  （旧结论立即清空）
       ├─ await fetchCloudSnapshots()              :249  ← 当前主要阻塞点
       ├─ await fetchLocalLatestSafe()             :272  （本地快照 + refs/latest）
       ├─ await checkLocalChangedSafe(mode)        :277  （仅主动检查，checkSnapshot）
       ├─ 扫描 / 增量 stat                          :287-312
       └─ resolveNativeSyncVerdict + publish       :313
```

面板结论区是 `v-if="result"`（[NativeSyncCheckCard.vue:16](../src/features/s3Backup/components/NativeSyncCheckCard.vue#L16)），检查一开始 `result` 被置空，所以卡片直接消失。

### 2.3 组 3A 的作用边界

- 只更新底部状态栏（[index.ts:238](../src/features/s3Backup/index.ts#L238)）。
- 只响应内核 `syncPending` / `syncing` 广播；插件自己的只读检查不产生这些事件。
- 状态栏定时刷新仍依赖面板注册的检查执行器（[index.vue:160](../src/features/s3Backup/index.vue#L160)、[index.ts:491](../src/features/s3Backup/index.ts#L491)），关闭面板后不刷新。
- 未勾选“在思源底部状态栏显示同步状态”时，3A 完全不可见。

---

## 三、问题清单（按影响排序）

| # | 问题 | 证据 | 影响 |
|---|---|---|---|
| P0-1 | 云端快照列表无客户端超时，且是检查流程首个 `await` | [:249](../src/features/s3Backup/composables/useNativeSyncCheck.ts#L249)；接口 >45 s；S3 timeout=300 s | 面板长时间无结论，用户以为卡死 |
| P0-2 | 检查开始清空旧结论 | [:244](../src/features/s3Backup/composables/useNativeSyncCheck.ts#L244)、[卡片:16](../src/features/s3Backup/components/NativeSyncCheckCard.vue#L16) | loading 期间无任何可读信息 |
| P0-3 | 检查单飞且重复点击静默忽略 | [:193](../src/features/s3Backup/composables/useNativeSyncCheck.ts#L193) | 用户重复点击得不到反馈 |
| P0-4 | 云端列表慢时，本地结论也被一起阻塞 | 云端在 checkSnapshot/扫描之前 | 本地明明 300ms 可算完，却要等云端 |
| P1-1 | 每次检查都真打 S3 ListObjects | `getCloudRepoSnapshots` 每次都走云端 | 端点慢时反复付出 10–300 s |
| P1-2 | 失败/超时文案不够明确 | 只有统一“检查失败” | 无法判断是云端慢还是本地问题 |
| P1-3 | 状态栏刷新依赖面板挂载 | [index.ts:491](../src/features/s3Backup/index.ts#L491) | 面板关闭后状态栏停止刷新（3B 范围） |
| P1-4 | `checkSnapshot` 与云端串行 | [:277](../src/features/s3Backup/composables/useNativeSyncCheck.ts#L277) | 当前 300ms 可接受；缓存失效时会被放大 |

---

## 四、目标与非目标

### 4.1 目标

1. 点击检查后 **1 秒内**先显示本地结论（本地快照 ID + `checkSnapshot` + 事件增量扫描）。
2. 云端快照读取 **10 秒超时**，超时/失败不阻塞本地结论，并给出明确状态。
3. 云端列表结果做短 TTL 缓存，减少重复 S3 调用；手动检查可强制刷新。
4. 检查期间保留上一次结论与时间，避免界面“空白”。
5. 保持只读边界：不上传、不下载、不删除、不改同步配置。
6. 旧版本思源（无 `checkSnapshot` / `syncPending`）仍能回退到修改时间 + 定时刷新。

### 4.2 非目标

- 不修改思源同步配置、不触发同步、不改变 `data/` 内容。
- 不做文件级差异列表（`diffRepoSnapshots`）与“具体哪些文件未同步”。
- 不改插件 ZIP 备份 / S3 上传逻辑。
- 不在本阶段迁移状态栏调度到实例（属于 3B，单独评审）。

---

## 五、实施阶段

### 阶段 A：云端读取超时 + 明确失败（P0，独立可交付）

**改动点**

- [useNativeSyncCheck.ts](../src/features/s3Backup/composables/useNativeSyncCheck.ts)
  - 新增 `CLOUD_SNAPSHOT_TIMEOUT_MS`（建议 10s）。
  - `fetchCloudSnapshots()` 外层加超时包装：`Promise.race([请求, 超时])`。
  - 超时后不再等待内核回包；用检查批次 `runId` 隔离迟到结果，避免旧请求覆盖新结果。
  - 结果新增 `cloudState: "loading" | "ok" | "timeout" | "error"`。
- [NativeSyncCheckCard.vue](../src/features/s3Backup/components/NativeSyncCheckCard.vue)
  - 失败/超时与“无快照”区分：显示“云端读取超时，可重试”。
- i18n：新增超时/重试文案。

**为什么**：直接消除最长等待；即使端点继续慢，用户 10 秒内能得到确定反馈。

**风险**：`fetchSyncPost` 无法真正取消底层请求；超时后内核仍在后台执行。需日志记录真实耗时，并在下一次检查时以新 `runId` 覆盖。

**验收**：端点不可达/挂起时，10 秒内出现“云端读取超时”，且可以再次点击重试。

---

### 阶段 B：本地结论先出，云端异步补齐（P0）

**改动点**

- 拆分检查为 `runLocalCheck()` 与 `runCloudCheck()`：
  - 本地：读取 `repo/refs/latest` + 快照列表 + `checkSnapshot` + 事件增量/扫描 → 立即 `publish`。
  - 云端：独立请求，成功后合并进结果并再次 `publish`。
- 结果新增 `phase: "local" | "full"`，`cloudState` 沿用阶段 A。
- 不再在检查开始时把 `nativeSyncCheckResult` 置空；改为保留上次结果并标记“检查中”。
- 卡片：
  - 本地结论先展示，云端区域显示“读取中/超时/无快照”。
  - 结论文案区分“本地判定”与“含云端判定”。

**为什么**：本地计算只要约 300ms，没有必要被云端阻塞；这是用户“很久才显示”的直接解法。

**风险**：本地结论先出时可能与云端不一致（例如云端有更新）；必须在 UI 上明确“云端读取中”，云端结果到达后自动修正。

**验收**：在 9000 文件/434MB 工作区，点击后 1 秒内出现本地结论；云端慢不影响本地展示。

---

### 阶段 C：检查过程反馈（P1）

**改动点**

- 检查中保留旧结论，顶部显示阶段文案：“读取云端 / 校验本地 / 扫描变更”。
- 重复点击时提示“正在检查”（而不是静默忽略）。
- 可选“取消本次检查”（仅取消前端等待，不取消内核请求）。

**为什么**：长等待期间用户需要知道“还在做什么”，避免重复点击。

**风险**：仅 UI 与状态字段改动，无数据风险；文案需中英文同步。

**验收**：检查进行中能持续看到阶段与上次结论时间；重复点击有提示。

---

### 阶段 D：云端列表缓存与轮询治理（P1）

**改动点**

- 内存缓存 `cloudSnapshotsCache`：key 由 provider + endpoint + bucket 组成，TTL 建议 60–120 秒。
- 后台刷新（状态栏定时）优先读缓存；手动检查强制刷新。
- 缓存命中时结论标注“云端数据为 xx 前读取”。
- 失败不写缓存；保留上次缓存并显式标记“使用缓存”。

**为什么**：当前每次检查都真打 S3；端点慢时后台刷新也会反复付出成本。

**风险**：缓存陈旧可能让“云端更新”延迟暴露；必须显示读取时间并提供强制刷新。

**验收**：连续点击检查时，第二次起不再触发云端请求；缓存过期/手动刷新才重新拉取。

---

### 阶段 E：状态栏调度移出面板（3B，可选，需单独评审）

**改动点**

- 把 `checkNativeSync` 执行器从面板 composable 迁移到 `S3Backup` 实例或独立 service。
- 插件启动即按持久化设置创建状态栏并启动低频对账，关闭面板仍工作。
- 结合 `syncPending` / `syncing` 事件，把轮询降为 30–60 分钟兜底。

**为什么**：解决“状态栏只有打开面板才刷新”的结构性问题。

**风险**：初始化时序、异步 storage、幂等定时器；改动面最大，建议在 A–D 稳定后单独实施。

---

## 六、验收标准

### 6.1 功能

- 云端慢/不可达：10 秒内给出“超时”，可重试，本地结论不受影响。
- 云端无快照、本地无改动、本地有改动、两端都有改动：结论与组 2 矩阵一致。
- `checkSnapshot` 失败：回退修改时间，且 UI 标注“回退判定”。
- 旧版本思源：无事件/无 checkSnapshot 时行为不劣化。

### 6.2 性能

- 9000 文件 / 400MB 工作区：本地结论 <1 秒。
- 云端超时上限 10 秒；后台刷新不因云端慢而堆积。
- 检查期间不产生全量重复扫描（沿用事件增量 + 10 分钟对账）。

### 6.3 只读与兼容

- 无上传、下载、删除、配置写入。
- 仅读取 `data/` 元数据/内容（`checkSnapshot`）与 `repo/refs/latest`、云端快照元数据。
- 所有新增状态在 `NativeSyncCheckStatus` 内，状态栏图标全部可用离线 mdi 解析。

### 6.4 工程校验

- 新增单测：超时包装、`runId` 隔离、缓存 TTL、local-first 合并、错误映射。
- `vue-tsc --noEmit`、`vitest run`、`npm run build`、`npm run i18n:verify` 全部通过。

---

## 七、风险与回退

| 风险 | 缓解 |
|---|---|
| 超时后内核请求仍在跑，迟到结果覆盖新状态 | `runId` 批次隔离；迟到结果丢弃并记录日志 |
| 缓存导致结论陈旧 | 显示缓存读取时间；手动检查强制刷新 |
| 本地结论先出造成短暂不一致 | UI 明确“云端读取中”，云端到达后自动修正 |
| 超时阈值过短，正常慢请求被误判 | 默认 10s，记录实际耗时；可调为 15s |
| 改动面扩大 | 阶段 A/B/C/D 独立提交，每组单独验证与汇报 |

回退方式：各阶段均可通过恢复“云端前置 + 清空结果”的旧流程回退，不涉及持久化数据迁移。

---

## 八、待确认

1. 云端超时阈值取 **10s** 还是 **15s**？
2. 云端缓存 TTL 取 **60s** 还是 **120s**？
3. 是否接受“本地结论先出、云端后补”的展示方式？
4. 是否需要同时做阶段 E（3B），还是先稳定 A–D？

---

## 九、关键代码位置索引

| 内容 | 位置 |
|---|---|
| 检查主流程 / 清空结果 / 云端前置 | [useNativeSyncCheck.ts:192-344](../src/features/s3Backup/composables/useNativeSyncCheck.ts#L192-L344) |
| 结论判定矩阵 | [utils.ts:357-451](../src/features/s3Backup/utils.ts#L357-L451) |
| 云端/本地快照 API | [api.ts:1145-1172](../src/api.ts#L1145-L1172) |
| `refs/latest` 读取 | [BackupManager.ts:162-179](../src/features/s3Backup/modules/BackupManager.ts#L162-L179) |
| 面板结论区 | [NativeSyncCheckCard.vue:16-30](../src/features/s3Backup/components/NativeSyncCheckCard.vue#L16-L30) |
| 状态栏实时事件 | [index.ts:206-266](../src/features/s3Backup/index.ts#L206-L266) |
| 状态栏定时刷新 / 面板挂载依赖 | [index.ts:491](../src/features/s3Backup/index.ts#L491)、[index.vue:154-175](../src/features/s3Backup/index.vue#L154-L175) |
| 事件解析与订阅 | [syncEvents.ts:41-94](../src/features/s3Backup/modules/syncEvents.ts#L41-L94) |
