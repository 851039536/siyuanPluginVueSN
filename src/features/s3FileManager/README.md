# S3 文件管理

面向 S3 兼容存储（MinIO、Ceph、AWS S3、OpenList/Alist 代理等）的可视化文件管理器，仿 Windows 资源管理器交互：目录浏览、上传/下载、新建文件夹、移动/复制/重命名/删除、面包屑导航、右键菜单、操作日志与进度提示。

## 功能

- **共享 S3 连接与自有目录范围**：选用或新建共享连接档案，端点、凭证、桶、区域与 TLS 设置只维护一次；文件管理只保存自己的浏览根与超时。相同连接不需要再复制一次，确需另一个账号或桶时新建独立档案
- **双视图列表**：详细信息视图（名称 / 大小 / 修改日期，可点列头排序、`aria-sort` 表出方向，文件夹恒置顶）与图标网格视图；条目超阈值时「加载更多」增量渲染
- **多选交互**：单击单选、Ctrl/Cmd+单击切换、Shift+范围选（锚点失效时退化为单选）；右键未选中项时自动单选它；跨目录导航与写操作后自动清空选中
- **目录级局部刷新**：刷新只重新列举当前目录并在原列表上更新，不清空搜索、排序、选择集和已加载批次；失败保留上次结果并可重试。写操作只失效受影响前缀，仅当前目录受影响时刷新
- **文件操作**：新建文件夹、重命名、复制、移动、删除；文件夹操作递归收集全部 key，**移动先全量复制成功后才批量删除源**（避免半完成态丢数据），删除优先走 DeleteObjects 批量 API，失败清单写入日志 detail
- **快捷键复制粘贴**：Ctrl/Cmd+C 取得选中条目的内存快照，Ctrl/Cmd+V 粘贴到当前目录；只复用既有复制管线，不读写系统剪贴板
- **上传 / 下载**：多文件 / 文件夹上传（重名先确认覆盖；文件管理器大于 16MB 走 Multipart 分片，分片内重试且内存峰值按单片并发封顶），单文件 / 多选 / 文件夹递归下载（保持相对路径，已存在时先确认覆盖；先写临时文件并校验长度/响应完整性，成功后原子改名）
- **拖拽**：外部文件/文件夹拖入浏览区即上传到当前目录（文件夹递归保持相对结构，空目录补占位对象）；内部条目拖到文件夹=移动（多选整批拖动）
- **导航**：面包屑（根为 bucket 名）+ 返回上级 + 双击进入文件夹
- **右键菜单**：复用共享 `TieredMenu` 的 popup 模式，菜单项按选中态动态生成
- **操作日志**：所有文件操作记录到 `s3-file-manager-log`（成功 / 失败徽章、相对时间、失败清单可折叠展开），最多保留 200 条
- **进度反馈**：面板内共享 `ProgressBar` + 状态栏后台任务（progress / complete / fail）；取消会停止后续任务，并通过 AbortSignal 中止在途请求/分片、清理下载临时文件

## 使用方式

1. 在设置中启用「S3 文件管理」功能
2. 通过超级面板或 `openS3FileManager` 事件打开面板
3. 首次使用点击「配置」选择共享连接（或新建连接），填写本功能的浏览目录，测试连接后保存
4. 在列表中浏览、上传、下载或管理文件；右键条目可执行更多操作
5. 使用 Ctrl/Cmd+C 复制选中条目，再进入目标目录按 Ctrl/Cmd+V 粘贴；工具栏的“已复制 N 项”标签可清空缓冲区

## 存储

全部走 `PluginStorage` + `TypedStorage`（思源 `saveData` JSON 槽）。**不使用 SQLite**：插件数据目录位于思源同步目录内，Windows 下 SQLite 连接持有 `.db` 句柄会让同步引擎的 rename 失败。

| key | 内容 | 增长性 | 清理方式 |
| --- | --- | --- | --- |
| `s3-file-manager-settings` | 共享连接档案引用、浏览根、上传超时（不含凭证） | 固定单对象 | 在配置弹窗保存；切换/新建共享档案即覆盖本功能的引用与目录 |
| `s3-file-manager-log` | 操作日志（成功/失败、失败清单 detail） | 增长，上限 200 条 | 超限自动截断；日志面板「清空」 |
| `s3-file-manager-prefs` | 视图模式与排序偏好 | 固定单对象 | 切换视图/排序即覆盖 |

- **共享连接注册表**：`s3-connections` 由 `@/utils/s3/connectionStore` 统一维护并加密 AK/SK，S3 备份、文件管理、密码箱读写同一份档案；档案更新后各功能为新操作重建客户端，不再手工导入
- **旧槽退役**：`s3-file-manager-config` 与 `s3-backup-config` 只在一次性迁移中读取，提交并验证新档案及各功能范围后清除，不再写入
- **槽位登记**：以上 key 在 `src/config/storage/jsonSlots.ts` 登记（owner `s3FileManager`），由 `pnpm audit:storage` 双向核对
- **写盘策略**：日志与偏好各自串行化写盘（后一次等待前一次完成），并以写入瞬间的快照落盘；日志整份重写，体积由 200 条上限约束，不接受无界增长

## 架构

- **协议与连接层复用**：S3 协议能力位于共享层 `src/utils/s3/`（`types` / `connections` / `connectionStore` / `s3Protocol` / `s3Client` / `s3ObjectOps` / `s3Multipart` / `concurrency`），与 `s3Backup` 共用同一套 SigV4 实现与连接档案；连接字段界面也由共享 `S3ConnectionEditor` 提供。本模块零直接导入其他 feature（状态栏任务经 `@/features/statusBar/composables/useStatusBarTask` 这一公开入口，属「统一入口原则」的既定例外）
- **跨模块共享常量**：`TRANSFER_MAX_RETRIES` / `MAX_LOG_COUNT` / `MAX_LOG_DETAIL_FILES` / `S3_BACKUP_CONFIG_KEY` 定义在 `@/utils/s3/types`，两模块引用同一来源（存储键不再靠字面量维系）；重试循环走 `@/utils/s3/concurrency` 的 `runWithRetries`
- **目录列举**：`listDir` 基于 ListObjects V1 + `delimiter=/`，自动翻页聚合当前层文件与子文件夹前缀；达到页上限或续传令牌异常时显式抛 `S3ListingIncompleteError`，不把部分结果用于删除/移动。服务端**明确拒绝** delimiter（405/501 等方法集错误）时降级为全量列举后按 `/` 客户端聚合（`DelimiterUnsupportedError` 判别），网络/鉴权错误直接进入错误态；delimiter 被**静默忽略**（OpenList 等代理返回扁平结果）时由 `normalizeListing` 客户端折叠统一口径
- **复制 / 移动**：`copyObject` 的 `x-amz-copy-source` 头进签名（signedHeaders 字母序），源 key 复用 `encodeKeyPath` 的 RFC 3986 分段编码，规避中文 / 空格 key 的 403 SignatureDoesNotMatch
- **批量删除**：`deleteObjectsBatch` 使用 `POST /?delete`（每批最多 1000 个 key，带 `Content-MD5`，解析逐 key 错误）；仅当服务端明确返回 405/501/NotImplemented 等方法不支持错误时回退单对象删除，403/网络错误不误判。批量不支持会按客户端缓存，避免后续文件重复探测
- **目录级局部刷新**：手动刷新只失效当前目录缓存并在原列表上更新，失败保留旧列表；导航/首次加载仍走阻塞加载态。写操作只失效受影响目录前缀，仅当前目录受影响时才重新列举；预检失败不产生刷新请求
- **组件划分**：`index.vue`（编排壳：组合 composables + 装配各弹窗）+ `components/`（Toolbar / Breadcrumb / PathNav / EntryList / ContextMenu / ConfigDialog / NameDialog / MoveCopyDialog / LogPanel）+ `composables/`（依赖注入：client / entries / selection / clipboard / fileOps / transfer / logs / confirm / prefs / externalDrop）。路径导航由 `FmPathNav` 在主面包屑与目标弹窗间共用
- **文件快捷键**：`index.ts` 将面板真实可见性经内部 `isVisible` 传入，`index.vue` 在捕获阶段监听按键，避免持久化 Modal 隐藏后误触；判定逻辑在 `composables/shortcutKeys.ts` 保持纯函数。输入框、弹窗、传输/操作、加载/刷新进行中一律让位
- **传输骨架单一实现**：上传与下载的软取消、字节分数聚合、失败清单收集收敛在 `composables/transferBatch.ts` 的 `runTransferBatch`（不依赖 Vue / siyuan，可单测），两条链路只提供「单个任务怎么执行」
- **复制后删源单一骨架**：移动与重命名共用 `useS3FileOps` 内的 `copyThenDelete`（复制全成功才删源），各自保留提示、日志与受影响前缀处理
- **UI 复用共享组件**：弹窗外壳走 `Dialog`（遮罩点关「按下并抬起」语义、焦点接管与归还、`role="dialog"`、fade+scale 过渡）；确认走 `ConfirmDialog`；工具栏走 `Toolbar`；日志徽章走 `Tag`、失败清单折叠走 `Panel`；进度条走 `ProgressBar`；右键菜单走 `TieredMenu`（popup）。模块内**不再自建**同类控件
- **确认入口单一**：`composables/useFmConfirm.ts` 提供唯一的 Promise 式 `requestConfirm`（类型 `ConfirmRequest`），上传/下载/删除/清空日志共用同一个共享确认框，无回调式旧 API 与原生 `confirm` 回退
- **存储**：PluginStorage + TypedStorage，明细见上方「存储」章节
- **UI**：Vue 3 persistent Modal（`72vw` × `85vh`），Codex 风格，全 Token 化样式

## 已知约束

- 上传走共享层 `uploadFileSmart`：文件管理器阈值 16MB（共享层默认仍为 100MB，避免无回归数据改变 S3 备份行为）；≤阈值整包单 PUT，>阈值走 16MB 分片并允许 2 片并发，单片失败只重试当前片；存储端不支持分片（OpenList/Alist 等代理）时自动降级整包并告警，且按客户端缓存该能力结果
- 文件夹为 S3 的 0 字节占位对象（key 以 `/` 结尾），依赖 delimiter 或客户端聚合呈现层级
- 取消已接入 AbortSignal：上传会中止在途请求并 abort Multipart 会话，下载会清理临时文件；空目录占位创建尚未接取消通道
- 重名覆盖确认只覆盖**顶层文件**与远端同名文件（含从选择框与拖拽两条入口）；同名文件夹按 S3 语义合并、不提示，文件夹内部同名文件的覆盖不逐个 `HEAD` 预检
- 刷新以目录为最小单位：S3 没有增量变更接口，单行 `HEAD` 也覆盖不了文件夹，因此不提供逐条刷新
- 文件剪贴板只在内存中存在：目录导航、面板隐藏后重新打开都保留；切换连接档案、保存新配置、卸载插件或点击标签关闭时清空，不跨重载持久化。不提供 Ctrl+X 剪切，也不粘贴到选中的子目录，粘贴目标恒为当前目录
- 粘贴沿用“复制到”的覆盖语义：目标已有同名文件会被 `CopyObject` 覆盖，不新增另一种冲突确认策略；已在当前目录的条目跳过
