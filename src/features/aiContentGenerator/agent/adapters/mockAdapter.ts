// 对应 NamiDSH packages/llm-mock（MIT）
// 离线假模型：只用于单测与本地回归，不参与生产组装

import type { Context } from "../cordis"
import type { LlmAdapter, LlmRequest, StreamChunk } from "../llm"

export class MockAdapter implements LlmAdapter {
  async *stream({ messages, tools = [] }: LlmRequest): AsyncIterable<StreamChunk> {
    const last = messages[messages.length - 1]

    if (last?.role === "tool") {
      yield {
        type: "text",
        text: `工具返回了结果：\n\n${last.content}`,
      }
      return
    }

    const text = last?.role === "user" ? last.content : ""
    const hasTool = (name: string) => tools.some((tool) => tool.name === name)

    if (/时间|几点|日期/.test(text) && hasTool("get_time")) {
      yield {
        type: "tool-call",
        call: {
          id: "call_time",
          name: "get_time",
          arguments: "{}",
        },
      }
      return
    }

    yield {
      type: "text",
      text: `离线假模型回答：${text}`,
    }
  }
}

export const name = "llm-mock"
export const inject = ["llm"]

export function apply(ctx: Context): void {
  ctx.effect(() => ctx.llm.registerAdapter("mock", new MockAdapter()))
}
