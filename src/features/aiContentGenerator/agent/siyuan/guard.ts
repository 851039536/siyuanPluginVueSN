// 确认门 + 写前快照：挂在 tools/pre-execute 上，是「模型能动手」的唯一闸口。
// 对齐思源：有本地写入/数据外发/外部计费的调用先问用户；首写前创建快照；
// 拒绝/超时只让本次调用 skipped，不终止整轮对话；快照失败则中止本轮（不允许无恢复点写入）。

import type { Context } from "../cordis"
import type { ToolExecution, ToolPreview } from "../tools"
import type { ToolEffects } from "@/types/ai"
import { needsConfirm } from "../approval/policy"
import type { AgentRunContext } from "./runContext"
import type { SnapshotGate, SnapshotStatusInfo } from "./snapshot"

export const name = "tool-guard"
export const inject = ["tools", "approval"]

export interface GuardConfig {
  run: AgentRunContext
  snapshot: SnapshotGate
  /** 快照状态回调（面板展示「正在创建快照…」/失败原因） */
  onSnapshot?: (info: SnapshotStatusInfo) => void
}

/** 解析工具声明的副作用：动态声明优先，静态兜底 */
export function resolveToolEffects(
  meta: { effects?: ToolEffects, effectsFor?: (args: any) => ToolEffects } | undefined,
  args: any,
): { effects: ToolEffects, declared: boolean } {
  if (!meta) return { effects: {}, declared: false }
  if (meta.effectsFor) {
    return {
      effects: {
        ...meta.effects,
        ...meta.effectsFor(args),
      },
      declared: true,
    }
  }
  if (meta.effects) return { effects: meta.effects, declared: true }
  return { effects: {}, declared: false }
}

/** 写操作影响范围是否落在本地（决定快照是否有回滚价值） */
export function needsLocalSnapshot(effects: ToolEffects, effectScope?: string): boolean {
  if (effects.localWrite !== true) return false
  return effectScope === undefined || effectScope === "" || effectScope === "local" || effectScope === "mixed" || effectScope === "unknown"
}

export function apply(ctx: Context, config: GuardConfig): void {
  const { run, snapshot, onSnapshot } = config

  ctx.effect(() => ctx.on("tools/pre-execute", async (exec: ToolExecution, next: () => any) => {
    const tool = ctx.tools.get(exec.name)
    // 未注册工具交给 ToolRuntime 统一报错（保持原有错误文案）
    if (!tool) return next()

    const { effects, declared } = resolveToolEffects(tool.meta, exec.args)
    exec.effects = effects
    exec.title = tool.meta?.title
    const alwaysConfirm = tool.meta?.alwaysConfirm === true

    /** 向宿主请求确认；返回是否放行 */
    const askApproval = async (): Promise<boolean> => {
      let preview: ToolPreview | undefined
      try {
        preview = await Promise.resolve(tool.meta?.preview?.(exec.args))
      } catch {
        preview = undefined
      }
      const decision = await ctx.approval.request({
        id: `${exec.sessionId ?? "session"}::${exec.callId ?? exec.name}`,
        tool: exec.name,
        ...(tool.meta?.title ? { title: tool.meta.title } : {}),
        effects,
        ...(tool.meta?.effectScope ? { effectScope: tool.meta.effectScope } : {}),
        args: (exec.args && typeof exec.args === "object") ? exec.args : {},
        ...(preview ? { preview } : {}),
      }, exec.signal)
      return decision.approved === true
    }

    const writeEnabled = run.write?.enabled === true
    // 只读模式：不改变既有行为（联网搜索等副作用工具照旧直接执行），
    // 但任何声称会本地写入的工具都不允许执行（防止将来漏注册的写工具绕过开关）
    if (!writeEnabled) {
      if (effects.localWrite === true) {
        return { allow: false, reason: "写入能力未开启" }
      }
      // 新增的外发能力（如 web_fetch）不受写入开关影响，始终要求确认
      if (alwaysConfirm && !(await askApproval())) {
        return { allow: false, reason: "用户拒绝或确认超时，操作未执行" }
      }
      return next()
    }

    const confirmMode = run.write?.confirmMode ?? "risk"
    const needsAsk = alwaysConfirm || needsConfirm({
      tool: exec.name,
      declared,
      effects,
      permissionMode: "allow-session",
      isSessionAllowed: (name) => ctx.approval.isSessionAllowed(name),
      confirmMode,
    })

    if (needsAsk && !(await askApproval())) {
      return { allow: false, reason: "用户拒绝或确认超时，操作未执行" }
    }

    // 首写前快照：失败会抛 AgentSnapshotError，中止本轮（不允许无恢复点写入）
    if (needsLocalSnapshot(effects, tool.meta?.effectScope)) {
      await snapshot.ensure(run.write?.snapshot ?? "auto", onSnapshot)
    }

    return next()
  }))
}
