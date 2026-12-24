# 操作日志接入说明

操作日志是活动审查工具：每个实际动作在**结束后**记一条结果，不做调试追踪、不记录操作开始／进行中，也不保存原始数据。页面读取共享服务的内存记录，磁盘保存为按段追加的 NDJSON。

## 何时记录

用户明确提交或后台任务实际执行了下列动作时记录：数据增删改、配置保存、文件／资源写入、导入导出、上传下载、同步推送、脚本执行、外部请求，以及比较、查询、分析、显式导航这类主要只读动作。

**不要记录**：打开／关闭面板或弹窗、展开折叠、标签切换、未提交输入、滚动、筛选分页、轮询、预加载、缓存刷新、自动探测、内部重试或一个业务动作的每个内部步骤。一次组合动作记一条并在 `facts` 中放计数；后台任务只在最终有结果时记一条，无事可做不记。校验失败（动作尚未开始）不记；已经开始后的异常、部分失败与取消要记。

在拥有该动作的业务边界包装一次，而不是在按钮点击、回车键或弹窗关闭时记录，这样 Dock、命令、快捷键与后台调度共享同一入口。不要在内层重复记外层已经包裹的动作。只读工具在被明确执行时记一条，打开它不算执行。

## 共享入口

```ts
import {
  reportOperation,
  runLoggedOperation,
} from "@/utils/operationLog"
```

简单动作使用 `runLoggedOperation`。它等待 Promise，返回原结果、原样抛出异常，不改变控制流；日志不会等待磁盘写入。

```ts
const result = await runLoggedOperation({
  module: "resourceManager",
  action: "resource.delete",
  title: t.logDelete,
  target: resource.name,
  trigger: "user",
}, () => manager.delete(resource, options))
```

- `module` 必须是该动作所属功能的 `FeatureId` 字符串（编译期约束）。一个功能内的子工具用 `scope` 区分，如 `toolCollection` + `scope: "unitConverter"`。插件级基础设施才用 `"core"`。
- `action` 用稳定的点分代码，如 `resource.delete`；一份功能内的动作代码保持唯一。
- `title` 是**动词短语**，使用功能已有 i18n 或新增的中英文键，不包含目标或用户输入。`target` 单独放对象名称。
- `trigger` 缺省为 `user`；定时器／自动任务用 `background`。
- `facts` 是短展示事实 `{ label, value }`，只放计数、模式、状态、耗时类信息，最多 8 项。`label` 必须避免“密码／令牌／密钥”等敏感主题（清洗器会整项丢弃）。

批量操作、部分成功或由事件回调完成结果时用 `reportOperation(spec, result)`。它不等待，也不改变原流程；`result.outcome` 是 `success | partial | failed | cancelled`，可另带 `facts`、`durationMs`、`error`。`runLoggedOperation` 的结果若自然表示部分成功或取消，可通过第三个参数分类：

```ts
await runLoggedOperation(spec, () => batch(), {
  classifyResult: result => ({
    outcome: result.failed ? "partial" : "success",
    facts: [{ label: t.logFailedCount, value: String(result.failed) }],
  }),
  classifyError: error => isCancel(error) ? { outcome: "cancelled" } : undefined,
})
```

分类回调自身抛错会被忽略，不影响业务结果。后台任务没有可等待的 Promise 时用 `reportOperation`。`cancelled` 是已经开始的操作用户取消，不是取消表单编辑。

## 安全字段

日志只接受展示文本，不接受 raw manager、表单、配置对象、请求响应或返回体。不要把这些对象展开进 `facts`。

**禁止进入记录**：正文／笔记内容、剪贴板、提示词或 AI 回复、评论与搜索词、密码、用户名、密钥、令牌、Cookie、Authorization、请求头／体、脚本参数、文件内容、堆栈。提交说明也只记文件数量，不记提交正文。

**可以作为 target 或数量**：用户可识别的文档标题、资源名、仓库／项目名、路径、主机、条目名、设置键。URL 只留协议、主机与路径（清洗器会去掉 userinfo、查询串、片段）；绝不主动带上查询参数。错误原因首选本模块已翻译的安全说明；否则由 `runLoggedOperation` 自动清洗异常并只存单行摘要。未知异常消息仍可能含敏感文本，所以敏感模块要在 `classifyError` 中返回自己的安全说明，而不依赖自动处理。

事实值必须短小（上限 160 字符），标题上限 120，目标上限 160，错误上限 400；超长会被截断。调用方仍需在构造字段时进行最少披露。

## i18n 与文件边界

动作标题、事实标签使用现有功能 i18n；缺少时同时补 `src/i18n/zh_CN/<feature>.json` 与 `en_US/<feature>.json`。记录保存当时的标题快照，历史记录不会因后续切换语言而重译。不要为日志接入新建通用翻译工具或修改共享核心；通用能力由 `@/utils/operationLog` 提供。

只修改自己负责的功能目录及其同名 i18n 文件。不要改 `src/utils`、`src/index.ts`、`src/config`、`src/features/index.ts`、图标、操作日志页面或其他功能。每个接入点应保留原有返回值和异常；不要改变原有确认／取消逻辑或让记录失败阻断业务。

## 核对

每个负责的功能至少检查一条主要的实际动作，并优先覆盖会产生持久化、文件或外部影响的入口。纯展示且没有实际动作的功能在交付说明中注明“无记录点”，不要为了有记录而记打开面板。交付时列出修改的文件、接入的动作及位置、未接入的入口和原因。
