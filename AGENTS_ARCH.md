# AGENTS_ARCH.md

代码组织规范：Composable 提取、文件头注释、单文件行数上限、模块提取判定与组件文件夹组织。

## 强制规则：Composable 提取

**当 feature 的 `index.vue` 中某块逻辑超过 3 个相关函数/ref，或被 2 个以上组件共享时，必须提取为独立 composable**，不得保留在组件内部，也不得下放到子组件中。

### 判断标准

| 场景 | 做法 |
|------|------|
| `index.vue` 中与某个子领域相关的 ref + 函数 ≥ 3 个 | 提取为 `composables/useXxx.ts` |
| 同一逻辑被 2 个以上 `.vue` 组件复用 | 提取为 composable，各组件共享调用 |
| 逻辑仅 1~2 个函数且仅 1 个 `.vue` 使用 | 可保留在组件内（或放到 `utils.ts` 如果是纯函数） |
| 子组件需要引入父层状态管理（如 `useGitOps`）来自己处理逻辑 | ❌ **禁止**。子组件应保持纯展示，逻辑放在 composable 中由父层编排 |

### 禁止将逻辑下放给子组件

子组件（`components/` 下的 `.vue` 文件）应保持**纯展示组件**角色：接收 props、emit 事件。**禁止**在子组件内部导入 `useXxx` composable 来自行编排业务逻辑。

**反面案例**（下放给子组件）：
```
ProjectCommitList.vue 导入 useGitOps → 自己调用 loadCommits()
  ↓ 后果：
  · 组件从展示变为容器，职责越界
  · 同一操作在父层和子层各有一份状态管理，产生冲突
  · 破坏架构一致性（其他 git 操作全在父层编排，仅此一个例外）
```

**正确做法**（提取 composable，父层编排）：
```
useGitOps.ts ← 封装状态 + 函数
  ↑ index.vue 调用，将返回的 ref/函数通过 props 传给子组件
  ↓ ProjectCommitList.vue 仅 emit 事件（如 reloadCommitLog）→ 父层 composable 方法处理
```

### Composable 模式要求

所有 composable 必须遵循**工厂函数 + 依赖注入**模式。禁止在 composable 内部直接导入其他 composable，所有外部依赖通过参数对象显式传入：

```typescript
// composables/useXxx.ts
export function useXxx(deps: {
  // 响应式状态（来自其他 composable 的返回值）
  someRef: Ref<SomeType>
  // 异步操作（来自其他 composable 的方法）
  doSomething: (id: string) => Promise<void>
  // 存储槽位（来自 TypedStorage）
  storageSlot: TypedStorage<Type>
}) {
  const { someRef, doSomething, storageSlot } = deps

  // 本 composable 私有的响应式状态
  const localState = ref<Type>(initialValue)

  // 本 composable 的方法
  function handleXxx() { /* ... */ }

  return { localState, handleXxx }
}
```

**关键约束**：

| 规则 | 说明 |
|------|------|
| 依赖注入 | 所有外部依赖必须通过 `deps` 对象传入，禁止在 composable 内部 `import` 其他 composable |
| 返回值解构 | 调用方从返回对象中按需解构：`const { localState, handleXxx } = useXxx({ ... })` |
| 纯函数优先 | 不依赖 Vue 响应式的工具函数放到 `utils.ts`（如 `relativeTime()`），仅在需要 `ref`/`computed`/`watch` 时才创建 composable |
| 单文件单导出 | 一个 `useXxx.ts` 文件只导出一个 `useXxx` 函数 + 可能导出的公共常量 |
| 文件位置 | 放在 feature 的 `composables/` 目录下 |
| 命名规范 | 文件名 `useXxx.ts`，导出函数 `useXxx()` |

### 参考实现

`src/features/gitPush/composables/` 目录是标准模式集（共 29 个 composable）：

| Composable | 行数 | 依赖数 | 类型 |
|------------|------|--------|------|
| `useGitPush.ts` | ~400 | 1 个（GitPushManager） | 主聚合入口：按职责分解为 useProjectCrud / useGitOps / useGitTagsConflicts / useGitStats 4 个领域 composable |
| `useProjectFilters.ts` | 162 | 8 个（2 TypedStorage + 6 Ref） | 筛选/排序/分类管道，options 对象注入 |
| `useCardServices.ts` | 83 | 1 个（CARD_SERVICES_KEY inject） | 卡片服务注入 + 按 project.id 派生单项目 computed，被 ProjectCard/CardHeader/CardRemotes/CardActionBar 共用 |
| `usePagedList.ts` | 27 | 0 | 通用分页（被 CommitAnalysisPanel / LogPanel 两处复用，消除重复） |

## 强制规则：文件头注释

所有 `.ts` / `.vue` 文件顶部**必须**包含注释，简要说明文件功能。禁止遗漏或写"TODO"占位。`.scss` 文件不在此规则适用范围内。

**格式**：

```ts
// src/features/xxx/utils/xxx.ts — 文件功能说明
```

或单行（较短）：
```ts
// 文件功能说明
```

**各语言格式规范**：

| 文件类型 | 格式 | 示例 |
|---------|------|------|
| `.ts` / `.tsx` | `// 文件功能说明` | `// 思源 API 请求封装` |
| `.vue` | `<!-- 文件功能说明 -->` | `<!-- 文件上传对话框 -->` |
| `.json` (i18n 分片) | 顶部 JSON 注释 | 非源码文件不要求 |
| `.mjs` (脚本) | `// 文件功能说明` | `// i18n 分片合并脚本` |
| `.md` | 不要求 | — |

**注意点**：
- 注释应**简明扼要**（10~30 字），描述文件的**职责**而非实现细节
- 不要求文件路径前缀，仅写功能说明即可
- `.vue` 文件中注释放在 `<template>` 之前（文件最顶部）
- 新增文件时必须加上，修改已有的文件时建议补上缺失的注释
- i18n JSON 分片文件、配置文件（`vite.config.ts`、`eslint.config.mjs` 等）不强制要求

## 强制规则：单文件行数上限

单文件代码行数是衡量可维护性的关键指标。超过阈值必须拆分重构。

### 分级标准

| 级别 | 行数范围 | 评价 |
|------|---------|------|
| 理想 | ≤ 200 行 | 职责单一，易读易维护 |
| 可接受 | 200 ~ 300 行 | 轻微超限，可留可不拆 |
| 需要关注 | 300 ~ 500 行 | 建议重构，考虑拆分 |
| 严重超标 | 500 ~ 1000 行 | 强烈建议拆分 |
| 必须重构 | ≥ 1000 行 | 不可维护，必须拆分 |

### 不同场景建议

**前端组件（Vue/React）**：

- 理想范围：200 ~ 300 行（多数社区推荐的硬上限）
- 可接受：300 ~ 500 行
- 超过 500 行 → 应拆分逻辑与模板

**单一方法/函数**：

- 最佳实践：≤ 30 行（Rule of 30）
- 超过 50 行 → 应考虑提取子函数

### 常用拆分模式（触达 500 行时的首选解法）

| 原文件 | 拆分方式 | 说明 |
|------|---------|------|
| `utils.ts`（纯函数堆积） | 拆为 `utils/` 目录 + 汇聚 `utils/index.ts` | 按域分模块（`project` / `platform` / `diffText` / `gitOutput` …），`index.ts` **显式重导出与拆分前一致的导出面** ⇒ 消费方 import 路径零改动，`vue-tsc` 会捕获漏掉的导出（TS2305）。参考 `src/features/gitPush/utils/` |
| 巨型 Manager / Service | 抽纯函数（文本解析、格式化）到 `utils/`，类只留 IO 与编排 | 参考 `gitPush/managers/WorktreeOps.ts`：git 输出解析（porcelain / log / name-status / stash / branch）→ `utils/gitOutput.ts` |
| 巨型 `.vue` 组件 | 抽子组件 + 样式外置 `styles/` + 逻辑入 `composables/` | 见下方「模块提取判定」 |

### 关键考量：不只看行数

行数只是表象，真正需要优化的判断标准包括：

| 指标 | 阈值 |
|------|------|
| 行数 | > 300 行应警觉，> 500 行必须拆 |
| 圈复杂度 | 单个函数 > 10 ~ 15 |
| 嵌套深度 | 超过 4 层 |
| 职责数量 | 一个文件做 > 1 件事 |
| PR 变更行数 | > 400 行 reviewers 开始丧失注意力 |

**结论**：300 行是警戒线，500 行是必须优化的硬阈值，1000 行以上属于不可维护代码。但更重要的是职责是否单一，而非机械按行数拆分。

---

## 强制规则：模块提取判定标准

> **核心原则**：重复远比错误抽象便宜。在同一个问题出现 3 次之前，不要抽象。
> — Sandi Metz, *The Wrong Abstraction* (2016)

提取独立文件（模块化）不是"越拆越好"。错误的抽象比重复更难维护——它会固化错误的假设，让后续修改束手束脚。以下规则用于判断**什么条件下必须提取**以及**什么条件下不应提取**。

### 一、Vue 组件提取判定（`components/` 目录）

#### 必须提取（高置信度）

| 条件 | 说明 | 引用 |
|------|------|------|
| 被 **2 个以上**父组件复用 | DRY 原则的最小触发阈值。仅 1 处使用的组件不应提取（除非满足以下其他条件） | Rule of Three |
| 文件超过 **500 行**硬阈值 | 见上方「单文件行数上限」规则 | 项目硬规则 |
| 含有独立复杂的内部状态管理（**≥3 个** `ref`/`reactive` + 对应的操作函数） | 构成一个可独立理解、独立测试的 UI 概念单元 | 单一职责原则 |
| 通过 Vue 官方"紧密耦合组件"测试 | 子组件在父组件语境下有明确独立的子领域含义，且不是单纯的外观包装（如 `TodoListItem` 之于 `TodoList`） | Vue 官方风格指南 § 紧密耦合组件 |

#### 不应提取（过度模块化）

| 条件 | 说明 |
|------|------|
| 仅被 **1 个**父组件使用**且**是薄壳包装 | 仅含 `<slot>` + 极简状态（≤2 个 `ref`）+ 简单 CSS 外壳。提取后父组件反而更难阅读（需跨文件跳跃理解完整 UI 流） |
| 组件 **≤80 行**且无独立业务逻辑 | 拆分带来的文件碎片化成本超过可读性收益 |
| 仅是对原生 HTML 元素的简单封装 | 如 `<div class="card">` 包一层 `<slot>`，没有独立的数据/行为逻辑 |
| 提取后父组件反而**更难阅读** | 代码阅读者需要在 2 个文件间来回跳跃才能理解一个完整的 UI 区域 |

> **反面案例**：`CollapsibleSection.vue` — 仅被 1 个父组件使用、~50 行、仅含 1 个 `expanded` ref + `toggleExpanded` 函数 + `<slot>` 模板。无独立业务逻辑，是典型的薄壳包装，已合并回父组件。

#### Vue 官方补充指引

- **单例组件**（每页只用一次，如 `TheSidebar.vue`）：虽然只出现一次，但代表一个完整的独立 UI 区域（含自己的布局/样式/状态），应独立成文件。使用 `The` 前缀命名。
- **基础组件**（纯展示，如 `BaseButton.vue`）：即使暂时只用一次，因其通用可复用性质，应独立成文件。使用 `Base`/`App` 前缀命名。

### 二、TS 工具函数/常量提取判定（`utils.ts` / `types/index.ts`）

| 条件 | 判定 |
|------|------|
| 被 **2 个以上**文件使用 | **必须提取**（已有规则，AGENTS.md § 功能模块内代码分层） |
| 被 1 个文件使用，但逻辑复杂（**>30 行**） | **可提取**，提取可改善父文件可读性 |
| 被 1 个文件使用，且逻辑简单（**≤10 行**简单映射/常量） | **不应提取**，提取反而增加引用跳转成本 |

### 三、Composable 提取判定（`composables/` 目录）

详见「强制规则：Composable 提取」章节，核心标准：≥3 个相关 `ref`/函数必须提取，2+ 组件共享必须提取，1~2 个函数仅 1 处使用保留在组件内。

### 四、组件文件夹组织标准（`components/` 子目录）

`components/` 按**功能单元**组织：每个独立的视图/功能单元建一个**语义化文件夹**（文件夹名即功能名，一眼可定位）；该功能**专属**的组件全部归入其中；**复用**组件与复用逻辑归入各自的公共目录。平铺大量组件会使目录难以导航（文件数 ≥15 时问题尤为突出）。必须遵循以下分级标准：

#### 功能专属文件夹（强制）

| 条件 | 说明 | 示例 |
|------|------|------|
| 视图/功能单元组件较多 | 该功能专属的全部组件（含其区块、子组件、弹窗）归入同一语义化文件夹 | `ListView/`、`LogPanel/` |
| **入口统一为 `index.vue`** | 每个功能文件夹的入口组件统一命名 `index.vue`——文件夹名已表达功能，`index.vue` 即入口，看目录即可直达 | `ListView/index.vue` |

#### 复用组件 → `common/`（强制）

| 条件 | 说明 |
|------|------|
| 被 **≥2 个视图/功能**引用的组件 | 统一归入 `common/` 通用文件夹，禁止散落在某个功能文件夹内 |
| 面板级常驻组件 | 如顶部操作栏、空态提示、通用弹窗，统一放 `common/` |

#### 复用逻辑 → `composables/`（强制）

| 条件 | 说明 |
|------|------|
| 跨组件/跨视图共享的逻辑（`ref`/函数/computed） | 统一归入 `composables/`，禁止在功能文件夹内重复定义 |

#### 禁止事项

| 条件 | 说明 |
|------|------|
| 按组件类型分类 | 禁止 `charts/`、`dialogs/` 这类类型文件夹——同一功能的组件会分散在两处；图表等类型组件应并入其所属功能文件夹 |
| 复用组件混入功能文件夹 | 禁止被 ≥2 处引用的组件留在某个功能文件夹内，必须移到 `common/` |
| 功能入口使用非 index 名 | 入口文件必须叫 `index.vue`，禁止 `XxxView.vue` 之类分散入口命名 |

#### 正面案例（gitPush 重构后）

```
# gitPush/components/（语义化功能文件夹 + common/ + 入口 index.vue）
components/
├── common/            # 复用组件（跨 ≥2 视图）：EmptyState/LoadMoreButton/CommitFixDialog 等 18 个
├── ListView/          # 列表视图功能单元 —— 文件夹名即功能
│   ├── index.vue      # 列表视图入口容器（纯渲染）
│   ├── ProjectCard.vue# 卡片编排层（仅 project prop，数据/操作全注入）
│   ├── CardHeader.vue # 顶栏区块
│   ├── CardRemotes.vue# 远程状态区块
│   ├── CardActionBar.vue # 操作栏区块
│   └── ...            # BranchCommitList/WorkingTree/Conflict/Stash/Tag 等区块
├── StatsView/         # 统计视图功能单元
├── CommitAnalysis/    # 提交分析功能单元
├── CommitRuleCheck/   # 提交规则检查功能单元
├── LogPanel/          # 操作日志功能单元
├── LineStats/         # 行数统计功能单元
└── CodeReport/        # 代码报告功能单元
```

#### 反面案例

```
# 类型文件夹与功能文件夹混用 — 同一功能的组件分散在两处
components/
├── charts/            # 按类型分类，同一功能的组件被拆散
└── ListView/
    └── CardChart.vue  # 图表应并入所属功能文件夹

# 复用组件散落在功能文件夹内（被两处引用）
components/
├── ListView/
│   └── ShareDialog.vue   # ← 被列表 + 规则检查两视图引用，应放 common/
└── CommitRuleCheck/
    └── ShareDialog.vue   # 复制粘贴两份，应共用 common/ 一份

# 入口文件不用 index.vue
components/
└── ListView/
    └── ListView.vue   # ← 应命名 index.vue，文件夹名已表达功能
```

### 快速自检清单

提取前问自己：

1. **这个文件被 2 个以上的地方用到吗？** — 没有 → 大概率不该提取
2. **能用一句话说清这个文件的职责吗？** — 不能 → 职责不清晰，暂不提取
3. **提取后父文件是否反而更难读？** — 是 → 不要提取
4. **这是同一个问题的第 3 次出现吗？** — 不是 → 等到第 3 次再抽象（Rule of Three）

---

## 强制规则：代码优化三轮法与逐轮说明

**适用**：对既有功能/模块做「优化、重构、清理、整理」时（用户说「优化一下 / 重构 / 清一清 / 整理代码」）。新功能开发不套用；新功能交付前的自查可借用 R1/R3 清单。

### 三轮定义（顺序不可打乱，禁止合并成一次大改）

| 轮次 | 目标 | 允许的改动 | 本轮禁止 |
|------|------|-----------|---------|
| **R1 清理冗余** | 只删不加、只收敛不扩展 | 删除死代码 / 无效导入 / 无效类名 / 重复逻辑 / 调试输出 / 过期注释与文档；合并重复入口 | 新增抽象、重命名公共 API、调整布局或行为 |
| **R2 结构优化** | 只搬移 / 拆分 / 统一，不改对外行为 | 拆分超长函数与文件、提取公共逻辑到 `composables/` / `utils.ts`、统一命名与返回值、消除重复结构 | 顺手改样式 / 文案 / 功能；无测试覆盖时大改纯函数算法 |
| **R3 规范对齐** | 只做标准落地，不再动结构 | 按 AGENTS 系列规则检查格式、日志、异常处理、接口设计、文档说明、共享组件、SCSS / i18n / 存储规范；补测试与 README | 借机扩大范围做新功能；改动与本次目标无关的模块 |

### 逐轮说明（强制）

每一轮结束后，必须在回复中给出该轮的三段式说明，**不能只贴重构后的代码**：

1. **改了什么**：按文件/模块列出具体改动（删了什么、拆了什么、换了什么）。
2. **为什么改**：对应 R1/R2/R3 的哪条规则，解决的具体问题（引用 `文件:行` 或可复现现象）。
3. **可能带来什么风险**：行为 / 视觉 / API / 存储 / 性能 / 兼容性影响，以及本轮如何验证；没有已知风险也要写「无已知风险」并说明验证方式。

报告用中文；文件名与命令用代码格式；禁止用「已优化」「已整理」等笼统措辞代替具体说明。

### 执行纪律

- **一轮一验证**：R1/R2 结束至少运行 `pnpm typecheck` + 相关 `*.spec.ts`；R3 按 [AGENTS_BUILD.md § 验证分级](./AGENTS_BUILD.md#验证分级按改动面选范围非必要不要全量) 补 `audit:scss` / `audit:storage` / `i18n:verify` 等。`pnpm lint` 与 `pnpm build` 仍由用户执行。
- **可独立回退**：每轮改动保持可单独回退；高风险的行为 / API / 存储变更必须单独列出，不埋在清单里。
- **不越权**：用户只要求某一轮时，只做该轮，其余轮次在回复中明确列为「未做」。
- **SCSS 对应关系**：样式优化优先用 `pnpm audit:scss -- --only=r1` / `r2` / `r3` 按轮消费已有审计结果，禁止另写临时校验脚本（见 [AGENTS_BUILD.md § 构建与验证](./AGENTS_BUILD.md#构建与验证)）。

---

## 强制规则：纯函数测试文件放置

单元测试文件与**被测源文件同目录**，命名 `<源文件名>.spec.ts`（如 `src/utils/format.spec.ts` 对应 `src/utils/format.ts`）。
禁止建 `test/` / `tests/` / `__tests__/` 集中目录 —— 集中放置会让「改实现要找测试」产生跨目录跳跃，而同目录紧邻便于对照维护。

| 项 | 约定 |
|----|------|
| 命名 | `<源文件名>.spec.ts`，前缀与被测文件完全同名 |
| 位置 | 与被测文件同目录 |
| 内容 | 仅纯函数测试（纳测标准与「明确不做」清单见 [AGENTS_BUILD.md § 单元测试](./AGENTS_BUILD.md#单元测试)） |
| 文件头注释 | 同「强制规则：文件头注释」（`// 文件功能说明`） |
| 构建影响 | 无 —— `*.spec.ts` 从构建入口 `src/index.ts` 不可达，不会被打包 |
| 行数上限 | 不适用「单文件行数上限」—— 测试用例数量由被测函数的边界数决定，不因超 500 行而拆 |

**纳入范围（强制）**：改动已被 spec 覆盖的纯函数时，必须同批更新对应 spec。

