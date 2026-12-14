// 对应 NamiDSH packages/tools（MIT）
// 工具表 + 执行管线。每次调用经过三道 waterfall：
//   tools/pre-execute  → 执行前：审批、拦截
//   tools/execute      → 执行：可以包一层超时、沙箱
//   tools/post-execute → 执行后：可以改写结果

import type { Context } from "../cordis"
import { Service } from "../cordis"
import type { ToolSchema } from "../llm"
import type {
  AgentApprovalRequest,
  ToolEffectScope,
  ToolEffects,
  ToolSource,
} from "@/types/ai"

declare module "../cordis/context" {
  interface Context {
    tools: ToolRuntime
  }
}

export interface ToolDefinition extends ToolSchema {
  /**
   * 能力元数据（对齐思源 kernel/mcp/tools.Tool 的安全字段）。
   * 只影响确认/快照策略，不会发给模型。
   */
  meta?: ToolMeta
  execute(args: any, exec: ToolExecution): Promise<string | ToolResult> | string | ToolResult
}

/** 确认弹窗预览规格（对齐 AgentApprovalRequest.preview） */
export type ToolPreview = NonNullable<AgentApprovalRequest["preview"]>

export interface ToolMeta {
  /** 面向用户的中文标题（确认弹窗 / 工具卡片） */
  title?: string
  /** 来源；未声明按 native 处理 */
  source?: ToolSource
  /** 写操作影响范围（决定是否需要写前快照） */
  effectScope?: ToolEffectScope
  /**
   * 静态副作用。**未声明 = 按「可能写入」处理**（对齐思源 ReadOnlyHint 语义），
   * 因此只读工具也必须显式声明 `{ localRead: true }`。
   */
  effects?: ToolEffects
  /** 按参数动态判定副作用（优先于静态 effects），适合同一工具不同 action 的场景 */
  effectsFor?: (args: any) => ToolEffects
  /** 确认弹窗预览（有副作用且需确认时由确认门调用；仅用于展示） */
  preview?: (args: any) => Promise<ToolPreview | undefined> | ToolPreview | undefined
  /**
   * 无论写入能力是否开启都必须确认（用于网页抓取这类新增的外发能力）。
   * 不影响既有只读工具；缺省 false。
   */
  alwaysConfirm?: boolean
}

export interface ToolExecution {
  name: string
  args: any
  sessionId?: string
  /** 模型给出的工具调用 id（确认请求与 UI 关联用） */
  callId?: string
  /** 本次调用解析出的副作用（pre-execute 之前由调用方填充） */
  effects?: ToolEffects
  /** 本次调用的中文标题 */
  title?: string
  /** 用户取消信号：工具应尽早检查并中止（联网搜索等） */
  signal?: AbortSignal
}

export interface ToolResult {
  content: string
  isError?: boolean
  /** done = 正常结束；skipped = 用户拒绝/超时未执行；unknown = 执行被中断、结果未知 */
  state?: "done" | "skipped" | "unknown"
  /** 结构化元信息（宿主渲染引用/撤回；模型只读 content） */
  meta?: {
    docId?: string
    blockIds?: string[]
    truncated?: boolean
    totalChars?: number
    undoToken?: string
  }
}

export interface ToolDecision {
  allow: boolean
  reason?: string
}

export class ToolRuntime extends Service {
  private tools = new Map<string, ToolDefinition>()

  constructor(ctx: Context) {
    super(ctx, "tools")
  }

  /** 工具插件调用它登记自己。返回撤销函数，放进 ctx.effect 就能随插件自动注销 */
  register(tool: ToolDefinition): () => void {
    if (this.tools.has(tool.name)) {
      throw new Error(`tool "${tool.name}" already registered`)
    }
    this.tools.set(tool.name, tool)
    this.ctx.emit("tools/change")
    return () => {
      this.tools.delete(tool.name)
      this.ctx.emit("tools/change")
    }
  }

  /** 给模型看的工具清单 */
  list(): ToolSchema[] {
    return [...this.tools.values()].map(({ name, description, parameters }) => ({
      name,
      description,
      parameters,
    }))
  }

  has(name: string): boolean {
    return this.tools.has(name)
  }

  /** 读取工具定义（确认门需要它的 meta；未注册返回 undefined） */
  get(name: string): ToolDefinition | undefined {
    return this.tools.get(name)
  }

  async execute(exec: ToolExecution): Promise<ToolResult> {
    const decision = await this.ctx.waterfall("tools/pre-execute", exec, async (): Promise<ToolDecision> => ({ allow: true })) as ToolDecision

    let result: ToolResult
    if (!decision.allow) {
      result = {
        content: `已拦截：${decision.reason ?? "不允许调用"} ${exec.name}`,
        isError: true,
        state: "skipped",
      }
    } else {
      result = await this.ctx.waterfall("tools/execute", exec, async (): Promise<ToolResult> => {
        const tool = this.tools.get(exec.name)
        if (!tool) return {
          content: `没有这个工具：${exec.name}`,
          isError: true,
        }
        try {
          const output = await tool.execute(exec.args, exec)
          return typeof output === "string"
            ? { content: output, state: "done" }
            : { ...output, state: output.state ?? "done" }
        } catch (error: any) {
          return {
            content: `工具出错：${error?.message ?? String(error)}`,
            isError: true,
          }
        }
      }) as ToolResult
    }

    result = await this.ctx.waterfall("tools/post-execute", exec, result, async () => result) as ToolResult
    this.ctx.emit("tools/result", exec, result)
    return result
  }
}

export default ToolRuntime
