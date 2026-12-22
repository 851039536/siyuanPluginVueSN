# 密码箱

加密存储和管理密码条目的安全工具。支持按分类管理密码（可自定义分类和颜色）、搜索和筛选、
AES-256-GCM 加密存储、加密快照的云端（S3）与本地文件备份、覆盖式还原、自动备份与自动锁定。
快捷键：`Ctrl+Alt+W`。

## 存储

数据全部走思源 `saveData` JSON 槽（`PluginStorage` + `TypedStorage`），落盘位置
`<工作区>/data/storage/petal/<插件名>/`，**随思源同步与备份离开本机**（因此落盘内容必须是密文）。

| 槽 key | 内容 | 形态 |
|---|---|---|
| `password-vault-master-password` | 主密码验证哈希 + 生成它的 PBKDF2 迭代数 | `{ hash, iterations }`（旧版为纯字符串，读取时按 100000 迭代归一化） |
| `password-vault-verify-salt` | 验证盐（Base64） | 明文 |
| `password-vault-encryption-salt` | 条目加密盐（Base64） | 明文 |
| `password-vault-hint` | 密码提示 | **明文**（解锁前要展示，无法加密） |
| `password-vault-entries` | 条目数组，敏感字段整体加密 | `{ id, category, createdAt, updatedAt, version: 3, kdfIterations, encryptedPayload, iv }` |
| `password-vault-categories` | 分类数组（含分类名） | `{ format, kdfIterations, iv, data }` 单块密文（旧版为明文数组，保存时自动升级） |
| `password-vault-backup-salt` | 云端快照的 KDF 盐 | 明文（盐非机密；随信封头携带，重置不影响旧快照） |
| `password-vault-backup-settings` | 自动备份开关 / 云端保留份数 | 明文设置 |
| `password-vault-backup-state` | 设备标识 + 最近一次上传指纹 + 最近错误 | 明文状态（非增长） |
| `password-vault-security` | 自动锁定分钟数 / 关闭即锁定 | 明文设置 |

- 增长性：仅 `password-vault-entries` 随条目数增长（单槽整体重写，条目为小数据，符合
  `docs/参考/persistence.md` 的「加密单文档」形态）。
- 写入串行：所有 `load → 改 → save` 走同一条 promise 队列（`runExclusive`），并发编辑不会互相覆盖。
- 旧格式（v1「仅密码字段加密」/ v2 无迭代数）在解锁时按块自述参数解密，并立即以最新格式重写一次；
  此后不再探测。

## 加密与安全

**算法链**（无自研密码学，基元来自 `@/utils/cryptoPrimitives`）：

```
验证：PBKDF2-SHA256(主密码, verifySalt, N)                 → Base64 哈希（主密码不落盘）
加密：PBKDF2-SHA256(主密码, encryptionSalt, N) → AES-256-GCM（不可导出的 CryptoKey，仅内存）
条目：AES-GCM 密文，AAD 绑定条目 id（密文互换会认证失败）
分类：AES-GCM 密文，AAD 为固定域标签
```

- `N` 记录在验证槽/加密块内：老库 100000，新库 600000（OWASP 2023 建议值），
  可在「备份 → 设置 → 升级加密强度」显式提升（迁移前强制本地全量备份）。
- 换主密与升级共用一条「先写密文、后写验证槽」的流程；若进程中途崩溃，验证槽仍是旧密码的哈希，
  下次用**新密码**登录时会以「能否解开数据」为准自愈验证槽，不会丢数据。
- 自动锁定：空闲 N 分钟（默认 10，可设为不锁）清空密钥与内存明文；可选「关闭面板即锁定」。
- 剪贴板：复制密码类内容后 30 秒尽力清空（浏览器无法校验剪贴板内容，属降低残留窗口，不是安全边界）。

**已知边界（重要）**

- 主密码遗忘 = 数据永久不可恢复（含云端快照）。
- 密码提示为明文保存：**不要把密码本身写进提示**。
- 条目 id / 分类 id / 创建时间 / 更新时间为明文元数据（数量与活跃度可被统计）。
- S3 连接凭证（共享注册表 `s3-connections`）用应用内置密钥加密，只防「偶然翻到文件」，不防「拿到插件数据目录的人」；
  拿到即可删改桶内快照。建议使用最小权限的 Access Key，并开启桶版本控制。
- 若你曾用旧版「导出明文 JSON」导出过数据，或曾使用 v1 格式（名称/账号/描述明文），
  那些历史文件与思源 `repo/` 快照里可能仍有明文：请删除导出文件，并轮换受影响的密码。

## 备份与还原

- **共享连接档案**：不单独维护凭证，从 `s3-connections` 选用与备份/文件管理相同的连接档案；密码箱只在备份设置中保存档案引用、自己的根目录和超时（旧版随备份 `prefix` 的目录在迁移时固化，之后互不影响）
  （`@/utils/s3/configStore`），配置入口在「S3 备份 → 配置」。
- **快照** = 单个加密信封（`.json`），上传到 `<prefix>/password-vault/vault-<YYYYMMDD-HHmmss>-<deviceId>.json`：
  - 信封头明文：`format / version / createdAt / deviceId / kdf`；信封体为 AES-256-GCM 密文，
    AAD 绑定信封头元数据；载荷里是条目明文与分类（只存在于密文内部）。
  - 信封密钥 = `PBKDF2-SHA256("siyuan-password-vault-backup-v1:" + 主密码, backupSalt, 600000)`（域分离，与条目密钥不同源）。
- **地址可见**：面板「快照」页顶部常驻显示**云端目录**（`s3://<bucket>/<prefix>/password-vault/`）
  与**最近一次上传的完整对象 key**，两者都可一键复制；每个快照行悬停显示完整 key、行内也有复制按钮；
  备份成功提示里带上完整位置。从云端还原时，还原确认页同样显示来源 key。
- **自动备份**：默认关闭。开启后仅在密码箱**解锁期间**生效——数据变更后 2 秒去抖合并上传，
  两次自动上传最小间隔 20 秒；内容未变化（指纹相同）则跳过。登录成功时补偿一次。
  无定时器（数据只在解锁时变化，定时器纯属空转）。
- **保留份数**：默认保留本设备最新 10 份，修剪只删本设备、文件名时间可解析的旧快照；
  列举失败绝不删除。
- **还原**：任选云端快照或本地加密快照文件 → 输入**该快照创建时的主密码** → 校验并展示摘要 →
  确认后先自动生成一份本地全量备份（`sn-plugin-*.zip`，失败即中止）→ 覆盖写回全部槽 →
  当前会话直接以该密码登录。不做合并式还原。
- **本地文件通道**：「导出加密快照」可在无 S3 配置时使用，产物与云端快照同格式，可离线还原。

## 代码结构

```
composables/
├── usePasswordVaultData.ts   # 存储单例 + 会话密钥 + 串行写 + 条目/类别 CRUD + 快照数据出口 + 还原落盘
├── usePasswordVaultAuth.ts   # 登录/首次创建/校验/换密/KDF 升级
├── useVaultBackup.ts         # 备份面板的共享响应式状态与动作（含错误文案本地化）
└── useVaultI18n.ts           # plugin.i18n.passwordVault 取词（缺键回退）
modules/vaultBackup/
├── codec → utils/backupCodec.ts  # 纯函数：信封加解密、载荷构造/校验、指纹、文件名、保留裁剪（有单测）
├── remote.ts                 # S3 列举/上传/读取/删除（client 注入）
├── service.ts                # 备份/还原编排（复用 settingsBackup 做还原前全量备份）
└── manager.ts                # 实例生命周期：自动备份合并调度 + 空闲自动锁定（挂 __passwordVault）
```

## 待办（技术债）

- 存量组件（`EntryCard` / `EntryFormModal` / `CategoryManagerModal` / `ChangePasswordModal` /
  `PasswordVaultLogin` / `index.vue`）仍是硬编码中文，`passwordVault` i18n 分片里的存量键尚未全部接入；
  新 UI（备份/设置）已全部走 i18n。
- `CategoryManagerModal` 仍使用自建 6 色队列，未换成共享 `ColorField`。
- `composables/usePasswordVaultData.ts` 已超过 800 行，后续可按「会话/CRUD」拆分。
