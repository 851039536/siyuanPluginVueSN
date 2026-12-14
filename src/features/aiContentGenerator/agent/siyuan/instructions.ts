// 工作区 Agent 指令读取（对齐思源 data/storage/ai/AGENTS.md）：
// - 优先新路径，兼容旧 data/ai/AGENTS.md；
// - 上限 32 KiB（超出截断并标注）；文件不存在/读取失败返回空串；
// - fs 通过宿主 window.require 注入，纯 Node 测试可传入假实现。

import { readWorkspaceDir } from "@/utils/workspaceDir"

export const AGENT_INSTRUCTIONS_MAX_CHARS = 32 * 1024

/** 指令文件候选（新路径优先，兼容旧路径） */
export const AGENT_INSTRUCTIONS_PATHS = [
  "data/storage/ai/AGENTS.md",
  "data/ai/AGENTS.md",
] as const

export interface InstructionFs {
  promises: {
    readFile(path: string, encoding: string): Promise<string>
  }
}

function getNodeFs(): InstructionFs | null {
  try {
    if (typeof window !== "undefined" && typeof window.require === "function") {
      return window.require("fs") as InstructionFs
    }
  } catch {
    // 非桌面宿主 / 读取被拒绝：按无指令处理
  }
  return null
}

function joinPath(base: string, relative: string): string {
  return `${base.replace(/[\\/]+$/, "")}/${relative}`
}

/** 从指定工作区读取 AGENTS.md（测试可直接传入 fs 与目录） */
export async function readAgentInstructions(
  workspaceDir: string,
  fsLike: InstructionFs | null = getNodeFs(),
): Promise<string> {
  if (!workspaceDir || !fsLike) return ""

  for (const relativePath of AGENT_INSTRUCTIONS_PATHS) {
    try {
      const content = await fsLike.promises.readFile(joinPath(workspaceDir, relativePath), "utf-8")
      const text = typeof content === "string" ? content.trim() : ""
      if (!text) continue
      if (text.length <= AGENT_INSTRUCTIONS_MAX_CHARS) return text
      return `${text.slice(0, AGENT_INSTRUCTIONS_MAX_CHARS)}\n\n…（工作区指令已按 32 KiB 上限截断）`
    } catch {
      // 文件不存在：尝试下一个候选
    }
  }
  return ""
}

/** 运行时入口：解析工作区后读取（桌面端可用，其他环境返回空串） */
export async function loadAgentInstructions(): Promise<string> {
  const workspaceDir = await readWorkspaceDir()
  return readAgentInstructions(workspaceDir)
}
