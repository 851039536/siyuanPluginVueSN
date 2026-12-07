# 超级面板

统一的插件功能入口面板，将所有功能以双列卡片布局集中展示（窄屏回退单列）。支持功能搜索、开关管理、AI 设置（供应商、模型、API Key、联网搜索等）与一键打开各功能。快捷键：`Ctrl+Alt+P`。

内置供应商：通义千问、DeepSeek、小米 MiMo、OpenCode Go、自定义 API。OpenCode Go 走 OpenAI Chat Completions 兼容端点（`https://opencode.ai/inference/go/openai/v1/chat/completions`），按官方 2026-09 规则在每次请求注入 `x-opencode-session`（插件运行期固定 UUID v4，缺失会被 400 拒绝），API Key 按供应商存入 `aiApiKeys.opencode`。

自定义 API 端点兼容 OpenAI Chat Completions 协议：支持填写 OpenAI 兼容基地址（如 `https://api.example.com/v1`，请求时自动补全 `/chat/completions`）或完整端点 URL（以 `/chat/completions`、`/completions` 结尾原样使用）；规范化逻辑见 `@/utils/aiApi` 的 `normalizeCustomEndpoint`，仅请求时处理、不改存储值。选择自定义API供应商时，设置面板会显示「模型」输入框，模型名称须与 API 服务实际提供的名称一致（如 gpt-4o），缺失时请求前显式报错。

AI 配置支持「配置档案」（所有供应商通用）：可把整套 AI 设置（供应商/模型/自定义模型/API Key/自定义端点/思考模式）保存为命名档案（`PluginSettings.aiProfiles`，档案内敏感字段与 `aiApiKeys` 同走 AES-GCM 加密落盘）。在 AI 设置弹窗的「配置档案」Tab 中选择档案后点「应用所选档案」整组回填并立即生效（直接覆盖、无二次确认）；「保存当前配置」可将当前表单存为新档案，同名保存视为覆盖更新；「删除所选档案」移除该档案。激活配置仍由 `aiApiProvider/aiModel/aiCustomModel/aiApiKeys/aiCustomEndpoint/aiEnableThinking` 单组字段承载，运行期 AI 调用链路零改动。联网搜索固定使用 DeepSeek Search API（RAG 模式），密钥复用 `aiApiKeys.deepseek`，无独立配置项。

OpenCode Go 供应商下额外提供「第三方客户端配置」按钮（`components/OpenCodeGoGuideDialog.vue`）：弹窗展示 API 地址、`x-opencode-session` 自定义请求头与模型 ID（均可一键复制），并给出 Cherry Studio 的配置步骤，供用户把同一模型配置到插件之外的客户端。弹窗内参数为纯展示常量，与 `@/utils/aiApi` 的 `API_PROVIDERS.opencode`、`@/config/aiModels` 的 `opencode.common` 保持同源，不参与请求。
