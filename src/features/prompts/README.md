# 提示词库

管理常用提示词模板，支持分类筛选、动态内容块编辑和全局搜索。

## 功能

- 添加/编辑/删除提示词，支持多内容块编辑（上移/下移/删除，单条上限 20 块）
- 自定义分类管理（颜色标记）
- 左侧分类侧边栏垂直导航 + 全文搜索
- 一键复制内容块（成功/失败均在面板内提示）
- 旧格式自动迁移（content/content2/content3 → contents[]）
- 两栏布局 + Grid 等高卡片网格

## 界面结构

| 层 | 承载 | 说明 |
|---|---|---|
| 主面板 | `createModalVueApp` 宿主容器 | **外框（1px 描边 + 6px 圆角 + 底色）由宿主提供**；面板根 `.vp-panel` 只做布局，禁止再画边框（否则出现「框里套框」的双层圆角） |
| 添加/编辑表单 | 共享 `Dialog` | 控件全部为共享 `Input` / `Textarea` / `Select` / `Label` |
| 分类管理 | 共享 `Dialog` | `Input` + `ColorField` + `Button` |
| 删除确认 | 共享 `ConfirmDialog` | 默认插槽显示被删标题 + 确认文案，带 `accept-loading` |

**反馈通道**：面板由 10000 层级遮罩承载，思源 `showMessage` 的 toast 会被完全盖住，因此功能内**不使用 `showMessage`**：面板级结果写回面板内 `Message`（自动关闭 + 可手动关闭），表单校验/保存失败写回弹窗内 `Message` 与控件 `:error`。

## 存储

| 槽位 key | 内容 | 增长性 | 清理方式 |
|---|---|---|---|
| `siyuan-prompts` | 提示词数组（`Prompt[]`） | 增长型 | 上限 `MAX_PROMPTS = 500`：写入前拒绝、**加载时裁剪**；用户删除条目 |
| `siyuan-categories` | 用户自定义分类（内置 `default` / `all` 不落盘） | 增长型 | 上限 `MAX_CATEGORIES = 100`：写入前拒绝；分类管理弹窗删除 |
| `siyuan-skills` | 旧版技能数据（迁移源） | 只读 | 只回读不删除；迁移完成后不再读取 |
| `siyuan-prompts-migration-v1` | 一次性迁移标记（`1` = 已完成） | 单值 | marker 守卫，非每次启动侦测；读取失败不落标记以便重试 |

写盘规则：`PromptsStorage.runExclusive` 串行队列保证「读-改-写」不被并发覆盖；`persistOrThrow` 把 `PluginStorage.save` 的 `false` 转成异常，供上层回滚与就地提示。四个槽位均登记在 `src/config/storage/jsonSlots.ts`。
