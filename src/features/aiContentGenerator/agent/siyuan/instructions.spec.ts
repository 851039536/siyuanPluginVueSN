import {
  describe,
  expect,
  it,
} from "vitest"
import type { InstructionFs } from "./instructions"
import {
  AGENT_INSTRUCTIONS_MAX_CHARS,
  readAgentInstructions,
} from "./instructions"

function fakeFs(files: Record<string, string>): InstructionFs {
  return {
    promises: {
      async readFile(path) {
        if (Object.prototype.hasOwnProperty.call(files, path)) return files[path]
        throw new Error(`ENOENT: ${path}`)
      },
    },
  }
}

describe("readAgentInstructions", () => {
  it("优先读取 data/storage/ai/AGENTS.md", async () => {
    const fs = fakeFs({
      "E:/ws/data/storage/ai/AGENTS.md": "新路径指令",
      "E:/ws/data/ai/AGENTS.md": "旧路径指令",
    })
    await expect(readAgentInstructions("E:/ws", fs)).resolves.toBe("新路径指令")
  })

  it("新路径缺失时回退旧路径", async () => {
    const fs = fakeFs({
      "E:/ws/data/ai/AGENTS.md": "旧路径指令",
    })
    await expect(readAgentInstructions("E:/ws/", fs)).resolves.toBe("旧路径指令")
  })

  it("文件不存在或为空返回空串", async () => {
    await expect(readAgentInstructions("E:/ws", fakeFs({}))).resolves.toBe("")
    await expect(readAgentInstructions("E:/ws", fakeFs({
      "E:/ws/data/storage/ai/AGENTS.md": "   ",
    }))).resolves.toBe("")
    await expect(readAgentInstructions("", fakeFs({}))).resolves.toBe("")
  })

  it("超过 32 KiB 截断并标注", async () => {
    const fs = fakeFs({
      "E:/ws/data/storage/ai/AGENTS.md": "a".repeat(AGENT_INSTRUCTIONS_MAX_CHARS + 100),
    })
    const text = await readAgentInstructions("E:/ws", fs)
    expect(text).toContain("已按 32 KiB 上限截断")
    expect(text.length).toBeGreaterThan(AGENT_INSTRUCTIONS_MAX_CHARS)
  })
})
