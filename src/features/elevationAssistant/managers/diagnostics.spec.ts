import {
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  afterAll,
  describe,
  expect,
  it,
} from "vitest"
import { diagnoseExecutable } from "./diagnostics"

const workDir = mkdtempSync(join(tmpdir(), "dsh-elevation-diag-"))

afterAll(() => {
  rmSync(workDir, {
    recursive: true,
    force: true,
  })
})

describe("diagnoseExecutable", () => {
  it("损坏/非 PE 的 exe 判为无法判断，不降级成无需管理员", async () => {
    const broken = join(workDir, "broken.exe")
    writeFileSync(broken, "MZ-not-a-valid-pe")
    // 即使旁边有外部 .manifest，也不能掩盖内嵌 PE 无法解析
    writeFileSync(`${broken}.manifest`, `<requestedExecutionLevel level="asInvoker"/>`)

    const diagnosis = await diagnoseExecutable(broken)
    expect(diagnosis.kind).toBe("exe")
    expect(diagnosis.exists).toBe(true)
    expect(diagnosis.manifestSource).toBe("unreadable")
    expect(diagnosis.reasonCode).toBe("parseError")
    expect(diagnosis.recommendation).toBe("unknown")
    expect(diagnosis.targetPath).toBe(broken)
  })

  it("缺失目标/非 exe 给出对应分类", async () => {
    const missing = await diagnoseExecutable(join(workDir, "missing.exe"))
    expect(missing.kind).toBe("missing")
    expect(missing.exists).toBe(false)

    const txt = join(workDir, "note.txt")
    writeFileSync(txt, "hello")
    const other = await diagnoseExecutable(txt)
    expect(other.kind).toBe("other")
    expect(other.reasonCode).toBe("unsupportedFile")
  })
})
