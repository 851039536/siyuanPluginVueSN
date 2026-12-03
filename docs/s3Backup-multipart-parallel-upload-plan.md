# S3 备份上传分片并行 — 可行性审查与实施方案

> **日期**：2026-12-03
> **对象**：`src/utils/s3/s3Multipart.ts`（分片编排）、`src/utils/s3/s3Client.ts`（请求/签名）、`src/utils/s3/types.ts`（配置与常量）、`src/features/s3Backup/components/S3ConfigForm.vue`（配置 UI）
> **依据**：静态代码走查（未做运行时实测）
> **基线提交**：`2caefc5d`（走查基于**工作区当前状态**，含该提交之上的未提交改动；文中行号以此为准，后续改动需同步更新）

---

## 一、结论摘要

**可以做到分片并行上传，且改动集中在共享层单文件 `s3Multipart.ts`。**

- S3 Multipart 协议本身支持各 part 独立并发 `PUT`，完成后 `CompleteMultipartUpload` 按分片号汇总，无协议层障碍。
- 现有请求层 `S3Client.request` 无共享可变状态，天然可重入；并发池与重试设施（`runWithConcurrency` / `runWithRetries`）已在共享层存在。
- 需要改造的是 `uploadFileMultipart` 内部的 4 处串行假设（单片 Buffer 复用、进度按片起始偏移计算、`parts` 依 push 顺序、失败即 abort 的时序）。
- 代价：内存峰值从 ≈16MB 升到 ≈k×16MB；进度上报需改成聚合器；并发连接数上升需治理。
- **并行不是「一定更快」**：上行带宽已打满时不提速，收益出现在高 RTT、单连接限速、服务端单请求处理慢（反向代理等）的场景。因此默认并发取小值 3，并允许用户调为 1（等价回退到现行串行行为）。

---

## 二、现状链路与串行原因

### 2.1 调用链（两条业务入口共用同一共享函数）

```
useBackupOrchestrator.performManualBackup       src/features/s3Backup/composables/useBackupOrchestrator.ts:386-431
  └─ performS3Backup（全量上传）                 src/features/s3Backup/composables/useFullS3Upload.ts:149-305
       └─ runWithConcurrency(files, 2)          src/features/s3Backup/composables/useFullS3Upload.ts:189   ← 文件级并发
            └─ uploadFileSmart(filePath, key, onProgress)      :220
                 └─ useS3Backup.uploadFileSmart                src/features/s3Backup/composables/useS3Backup.ts:144-147
                      └─ uploadFileSmartShared                 src/utils/s3/s3Multipart.ts:175-201
                           └─ uploadFileMultipart（>100MB）     src/utils/s3/s3Multipart.ts:124-168
s3FileManager 上传（另一入口）                    src/features/s3FileManager/composables/useS3Transfer.ts:238
```

结论：并行化只需改 `uploadFileSmart → uploadFileMultipart` 这一层，`useFullS3Upload`、`useS3Backup`、`useS3Transfer`、`useLocalBackupList` 均无需改动。

### 2.2 当前是严格串行

`uploadFileMultipart`（`s3Multipart.ts:124-168`）：

- 只分配**一个** 16MB Buffer（`:134`），循环中 `fd.read` 读入同一 Buffer → `uploadPart` → 下一片（`:143-159`）。
- 源码注释已写明意图：「串行逐片：每片独立签名上传（await 完成后才覆写复用 Buffer，无并发写坏风险）」（`:142`）。
- 峰值内存 ≈ 16MB + 常数；代价是网络 RTT 与单片服务端处理时间完全串行叠加。

相关常量（`src/utils/s3/types.ts`）：

| 常量 | 值 | 位置 |
|---|---|---|
| `MULTIPART_MIN_SIZE` | 100MB（超过才走分片） | `:86-89` |
| `MULTIPART_PART_SIZE` | 16MB | `:92` |
| 文件级并发 `FULL_UPLOAD_CONCURRENCY` | 2 | `src/features/s3Backup/types/index.ts:135` |

### 2.3 请求层已具备并发条件

- `S3Client.request`（`s3Client.ts:331-549`）所有状态都在调用内闭包，无共享可变成员 → 可并发调用。
- 每片是独立签名的 `PUT ?partNumber=N&uploadId=…`（`s3Multipart.ts:64-85`），`CompleteMultipartUpload` 只需分片清单（`:91-107`）。
- 已有并发池 `runWithConcurrency`（`src/utils/s3/concurrency.ts:23-36`）与指数退避重试 `runWithRetries`（`:71-93`），可直接复用。

### 2.4 并行化的 4 个障碍

| # | 障碍 | 证据 | 影响 |
|---|---|---|---|
| B1 | 单片 Buffer 复用 + 串行 await | `s3Multipart.ts:134`、`:142-159` | 并行需 k 份缓冲，内存 k×16MB |
| B2 | 进度 = 片起始偏移 + 片内已发 | `s3Multipart.ts:149-158` | 并行时进度会**回退**，必须改聚合器 |
| B3 | `parts.push` 依赖完成顺序 | `s3Multipart.ts:155` | 乱序完成会让 Complete 清单乱序（部分服务端直接报错） |
| B4 | 失败即 abort 整个会话 | `s3Multipart.ts:161-164` + `useFullS3Upload.ts:217-235` | 并行需「停止启动新片 → 等在飞片 settle → abort」，否则留孤儿分片 |

### 2.5 其他已确认约束

- **无法免缓冲流式分片**：SigV4 需要整个 part 的 SHA256 作为 `x-amz-content-sha256`（`s3Client.ts:346`，`sha256Hex` 为同步 `createHash`，`s3Protocol.ts:25-27`）。每片一次同步哈希，量级约 10–30ms/16MB，k 片串行，不是瓶颈但会占用主线程。
- **超时语义不变**：每片独立受 `uploadTimeoutSec`（默认 240s）约束（`s3Client.ts:525-530`），并行后单请求超时更容易满足。
- **配置读取需通道**：`S3Client` 构造时复制配置（`s3Client.ts:88-92`），`config` 为 `private`，新增并发字段需暴露只读访问器才能被 `s3Multipart` 读到。
- **配置持久化零迁移**：`S3Config` 新增可选字段随整体加密落盘（`useS3ConfigStorage.ts:35-53,59-84`）；旧配置缺字段由表单 `watch + Object.assign` 兜底（`S3ConfigForm.vue:321-330`），与 `uploadTimeoutSec` / `allowSelfSigned` 同一模式。
- **i18n 需合并**：改 `src/i18n/{zh_CN,en_US}/s3Backup.json` 后执行 `pnpm i18n:merge`（见 `AGENTS_I18N.md:31-35`）。

---

## 三、可行性判定

| 维度 | 判定 | 理由 |
|---|---|---|
| S3 协议层 | ✅ 支持 | 各 part 为独立 PUT，S3 / MinIO / Ceph 均支持乱序并发，Complete 只要分片号升序 |
| 代码可改造性 | ✅ 低风险 | 请求层无共享状态；并发池/重试已存在；改造面仅 `uploadFileMultipart` 内部 |
| 内存 | ⚠️ 有条件 | 峰值 ≈ k×16MB（k=3 约 48MB，k=6 约 96MB）；需写死预算与默认值 |
| 进度展示 | ⚠️ 需改造 | 必须换成「已完成字节 + Σ在飞片已发字节」聚合，且保证单调不减 |
| 重试语义 | ✅ 保持 | 沿用「整文件失败 → abort → 外层重试」；可选增强为单片重试（同 partNumber 重传幂等） |
| 兼容性 | ⚠️ 需注意 | OpenList/Alist 等代理可能限流并发 PUT；不支持 Multipart 的降级路径（`MultipartUnsupportedError`）不受影响 |
| 实际收益 | ⚠️ 场景相关 | 见第四节 |

---

## 四、收益场景与反向结论

- 单个 >100MB 备份包按 16MB 切分，100MB = 7 片、500MB = 32 片，并行理论提速受 `min(k, 片数)` 限制，k=3 时约 3×。
- **提速成立**：跨境/高 RTT 链路（每片 RTT 叠加是主要成本）、单 TCP 连接被限速、存储端经反向代理后单请求处理慢（每片排队）。
- **不提速**：家用上行带宽已打满（常见 20–50Mbps）。此时并发只会让多个分片争抢同一条饱和上行，总吞吐不变。
- 因此本方案定位为「提高链路利用率、压缩尾部延迟」，不是「普遍加速」。并发=1 必须等价于现行串行实现，作为无损回退。

---

## 五、改造点清单（P0）

### 5.1 `src/utils/s3/types.ts`

- `S3Config` 新增 `multipartConcurrency?: number`，注释：分片并发数，1 = 串行；缺省走默认值。
- 新增常量 `MULTIPART_CONCURRENCY_DEFAULT = 3`、`MULTIPART_CONCURRENCY_MAX = 6`。
- `DEFAULT_S3_CONFIG` 补 `multipartConcurrency: MULTIPART_CONCURRENCY_DEFAULT`。

**为什么**：默认值 + 钳位边界需要单一数据源，类型层是现有配置常量的唯一归属（同 `uploadTimeoutSec`）。

### 5.2 `src/utils/s3/s3Client.ts`

- 新增只读访问器：

```ts
get multipartConcurrency(): number {
  const n = Number(this.config.multipartConcurrency)
  if (!Number.isFinite(n) || n < 1) { return MULTIPART_CONCURRENCY_DEFAULT }
  return Math.min(Math.floor(n), MULTIPART_CONCURRENCY_MAX)
}
```

**为什么**：`s3Multipart` 需要读并发度，但 `config` 是 `private`；加访问器比暴露 `config` 或给每个 multipart 函数加参数更小、且不改变 `uploadFileSmart` 签名（4 处调用方零改动）。

### 5.3 `src/utils/s3/s3Multipart.ts`（唯一实质逻辑改造）

`uploadFileMultipart` 内部重写为并行编排：

1. `partCount = Math.ceil(fileSize / MULTIPART_PART_SIZE)`；`k = client.multipartConcurrency`；按 `k` 建立 Buffer 池（每 lane 独占一份，片内复用，仍不产生「每片新分配」）。
2. 用 `runWithConcurrency(partNumbers, k, worker)` 驱动；worker 内 `fd.read(buf, 0, len, position)` 定位读（`pread` 语义，同一 FileHandle 多 lane 并发读安全），末片按实际长度切片。
3. `parts` 改为按 `partNumber - 1` 索引的定长数组（天然有序），Complete 前过滤空槽。
4. 进度改聚合器：`completedBytes`（已 settle 分片字节和）+ `inFlightSent[]`（在飞片已发字节），每次回调上报 `Math.min(fileSize, completedBytes + ΣinFlight)`；分片 settle 时清零该项并计入 `completedBytes`。保证单调不减。
5. 失败处理：模块内 `cancelled` 标志 → lane 取下一片前检查；置位后不再启动新片 → `Promise.allSettled` 等在飞片结束 → `abortMultipartUpload` → 抛首个错误（外层「整文件重试」语义不变）。
6. 建议抽出两个可测纯函数：`planParts(fileSize, partSize)` 与 `createPartProgressReporter(total)`，便于按 `src/utils/s3/s3Protocol.spec.ts` 的既有风格补单测。
7. 降级路径零改动：`MultipartUnsupportedError` → 整包单 PUT（`:190-200`）保持原样。

**为什么**：这是并行收益的唯一落点，且按 S3 协议语义（分片独立、Complete 汇总）改造，不触碰签名与 key 规则。

### 5.4 `src/features/s3Backup/components/S3ConfigForm.vue`

- 在「上传超时」后按同一 `form-group` 模式增加数字输入（`i18n.multipartConcurrency`）+ `form-hint`。
- `handleSave`（`:290-297`）里按 `uploadTimeoutSec` 同款钳位：非有限数/≤0 → 默认 3，>6 → 6，取整。

**为什么**：慢网或代理限流时用户必须能调低到 1；沿用既有钳位写法，避免新增校验分支。

### 5.5 i18n

- `src/i18n/zh_CN/s3Backup.json`、`src/i18n/en_US/s3Backup.json` 各加 2 个 key：`multipartConcurrency`、`multipartConcurrencyHint`（文案须点明「1 = 串行；默认 3；过大可能被存储服务限流」）。
- 执行 `pnpm i18n:merge` 生成合并产物 `src/i18n/{zh_CN,en_US}.json`，**不得手改合并产物**。

---

## 六、关键设计决策与取舍

| 决策 | 取值 | 理由 / 替代方案为何不选 |
|---|---|---|
| 并发默认值 | 3（可调 1–6） | 覆盖多数链路收益，内存 48MB 可控；自适应降档（先并行后自动退串行）状态机复杂、验证成本高，列为 P1 |
| 内存预算 | k×16MB | 保持 16MB 分片与 100MB 阈值不变，避免与 `s3Backup/README.md:26-28`「大文件上传策略」表述冲突 |
| 失败粒度 | 整文件重试（沿用现状） | 单片重试虽幂等，但会改变现有错误/日志语义；作为 P1 单独评估 |
| Complete 顺序 | 按 `partNumber` 索引定长数组 | 不依赖完成顺序，天然排除乱序风险 |
| 配置载体 | `S3Config.multipartConcurrency` | 走既有加密持久化，旧配置缺字段自动兜底，**无存储迁移** |
| 冻结 `uploadFileSmart` 签名 | 是 | 并发度经 `S3Client` 读取，4 处调用方（`useS3Backup` / `useFullS3Upload` / `useLocalBackupList` / `useS3Transfer`）零改动 |

---

## 七、验收清单

1. **并发生效**：上传 >100MB ZIP，临时按分片号打日志，确认同时在飞分片数 = `min(k, 片数)`。
2. **进度单调**：进度条百分比单调不减、最终到 100%，无回退/跳变（现整数百分比去重逻辑 `useFullS3Upload.ts:214-230` 仍可复用）。
3. **失败注入**：上传中断网或把 endpoint 指向不可达地址 → 会话被 abort（服务端无孤儿分片）、外层整文件重试、最终失败计数正确、日志有失败记录。
4. **兼容降级**：OpenList/Alist（不支持 Multipart）仍走 `MultipartUnsupportedError` → 整包单 PUT 并保留警告，行为不变。
5. **回退等价**：`multipartConcurrency = 1` 时行为与当前串行实现等价（可分片但无并发）。
6. **内存观测**：任务管理器峰值增量 ≈ k×16MB（k=3 约 48MB），无持续增长。
7. **配置持久化**：保存后重启思源，配置项回填正确；旧配置（无该字段）加载后显示默认 3。
8. **单测**：`planParts` / `createPartProgressReporter` 的边界（0 字节、正好整除、末片余数、并发=1）覆盖。

---

## 八、风险与回滚

| 风险 | 说明 | 缓解 |
|---|---|---|
| 并发连接过多 | 文件级 2 × 分片 k，k=6 时最多 12 条并发 PUT | 默认 3；文档与 hint 明示；k=1 即回退串行 |
| 代理限流 | 部分 S3 兼容代理对并发 PUT 返回 429/5xx | 复用 `runWithRetries`（429/5xx 可重试）与退避；用户可调低 |
| 内存上涨 | 峰值 k×16MB | 上限 6，写死预算并纳入验收第 6 项 |
| 进度抖动 | 多 lane 同时回调导致百分比跳变 | 聚合器 clamp + 沿用整数百分比去重 |
| 主线程哈希 | 每片同步 SHA256 | 每片 10–30ms 量级，k≤6 可接受；真流式（UNSIGNED-PAYLOAD）兼容性风险高，列为 P1 |

**回滚方式**：把 `multipartConcurrency` 调为 1 即等价现行实现；如需彻底回滚，还原 `s3Multipart.ts` 的 `uploadFileMultipart` 与原串行循环即可，其余文件的新增字段/UI 可独立保留（默认值等价旧行为）。

---

## 九、P1 未做项与不做清单

**P1（本方案不实施，仅登记）**

- 单片级重试（`runWithRetries(() => uploadPart(...), 1)`）：同 partNumber 重传幂等，可避免单次抖动触发整文件重传。
- 专用 `http.Agent`（keepAlive + `maxSockets = k`）：减少并发下 TCP/TLS 握手开销；需评估对 30s / 240s 超时语义的影响。
- `UNSIGNED-PAYLOAD` + `ReadStream` 真流式分片：省内存、省主线程哈希，但依赖服务端在非 TLS 下接受未签名载荷，兼容性风险高。
- 自适应并发（按失败/超时自动降档）：体验最好，但状态机复杂、验证成本高。
- 全局连接数治理：把「文件级并发 × 分片并发」统一为一个连接预算。

**不做**

- 不改 16MB / 100MB 阈值，不引入新的可配置分片大小（会与 `src/features/s3Backup/README.md:26-28` 的既有描述冲突，且收益不明确）。
- 不改上传 key 规则、去重逻辑、校验值计算与日志文案。
- 不改 `uploadFileSmart` 对外签名与 `S3Client.request` 的签名/重定向逻辑。
