# 第三方代码声明：NamiDSH（迷你 Cordis / Agent）

本目录是 [aa1143/NamiDSH](https://github.com/aa1143/NamiDSH) 的移植子集，用于在思源插件进程内运行
一个可插拔的 Agent 循环（对应上游 `packages/cordis`、`packages/llm`、`packages/session`、
`packages/tools`、`packages/system-prompt`、`packages/agent-loop`、`packages/tool-time`、
`packages/agent-spine` 的职责）。

- 上游版本：`629e9efcb121b2805a2f3c48565144b732c0ff7f`（main，2026-11-05）
- License：MIT（见下方全文）
- 未移植：`packages/webserver`、`apps/web`、`packages/tool-fs`、`packages/llm-deepseek`、
  `packages/llm-mock`（仅在测试中以 `adapters/mockAdapter.ts` 的形式保留等价能力）

## 相对上游的刻意偏差

1. **模型适配器换为统一 AI 层**：`adapters/unifiedAi.ts` 内部走 `@/utils/aiApi` 的
   `streamChatWithTools`，不直连任何供应商；工具流强制关闭 DeepSeek 思考。
2. **`AgentLoop.run` 增加单轮覆盖项**：`model` / `maxTokens` / `signal` 由调用方按轮传入；
   达到最大步数抛 `AgentMaxStepsError`，不把提示语当作回答返回。
3. **`Session` 增加 `compact(maxEvents)`**：内存会话按最近事件裁剪，裁剪后丢弃开头的孤立
   assistant / tool-result，保证 messages 以 user 开头。
4. **`ToolExecution` 增加 `signal`**：工具可以响应取消（联网搜索）。
5. **每轮以插件 config 传入运行上下文**（`agent/siyuan/runContext.ts`），不使用全局单例；
   工具与提示词段落随 run 插件一起卸载。
6. **事件总线 `parallel` 失败抛第一个原因**：仓库 `lib` 为 ES2020，没有 `AggregateError`。

## MIT License

MIT License

Copyright (c) 2026 纳米AI

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
