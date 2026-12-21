// 工作区根监听的显式基准（默认跳过；不是 CI 门禁）。
// 运行：$env:GITDESK_RUN_WATCH_BENCH="1"; npx vitest run <本文件>
//
// 这里只量 Windows 原生 watcher 的回调、合并通知、CPU、RSS 和 JS 活跃 handle；
// 不冒充整应用基准。整应用还要在同一埋点上看真实 git 进程数和界面帧时间。
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { ProjectFsWatcher, supportsRecursiveWorkspaceWatch } from "./ProjectFsWatcher"

const ENABLED = process.env.GITDESK_RUN_WATCH_BENCH === "1"

async function waitFor(cond: () => boolean, timeoutMs = 12000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (cond()) return true
    await new Promise((r) => setTimeout(r, 30))
  }
  return cond()
}

describe.runIf(ENABLED && supportsRecursiveWorkspaceWatch(process.platform))(
  "基准（显式运行）：ProjectFsWatcher 工作区根",
  () => {
    it("持续构建风暴的通知数有界，销毁后句柄回落", async () => {
      const root = mkdtempSync(join(tmpdir(), "gp-watch-bench-"))
      const watcher = new ProjectFsWatcher(600, () => {})
      try {
        // 生成一份比普通项目更大的依赖树；它们全都位于实际根监听范围内，
        // 正是「内核已经注册、JS 只能事后过滤」的最坏形态。
        mkdirSync(join(root, "src"), { recursive: true })
        mkdirSync(join(root, ".git"), { recursive: true })
        writeFileSync(join(root, "src", "main.ts"), "v0\n")
        let created = 0
        for (let pkg = 0; pkg < 120; pkg++) {
          const dir = join(root, "node_modules", `pkg-${pkg}`)
          mkdirSync(dir, { recursive: true })
          for (let file = 0; file < 25; file++) {
            writeFileSync(join(dir, `m${file}.js`), "module.exports = {}\n")
            created++
          }
        }
        mkdirSync(join(root, "dist"), { recursive: true })
        expect(watcher.watchWorkspace("bench", root)).toBe(true)
        const handleBaseline = (process as unknown as { _getActiveHandles: () => unknown[] })._getActiveHandles().length
        const cpuBefore = process.cpuUsage()
        const rssBefore = process.memoryUsage().rss
        watcher.resetDiagnostics()

        // 普通保存：一次通知
        writeFileSync(join(root, "src", "main.ts"), "v1\n")
        expect(await waitFor(() => watcher.getDiagnostics().workspaceNotifications >= 1)).toBe(true)
        const saveDiagnostics = watcher.getDiagnostics()
        expect(saveDiagnostics.workspaceNotifications).toBe(1)

        // 持续构建：每 30ms 写一批高频目录文件，持续约 1.2s，再等稳定期。
        watcher.resetDiagnostics()
        const burstStarted = Date.now()
        let sequence = 0
        while (Date.now() - burstStarted < 1200) {
          for (let i = 0; i < 30; i++) {
            const target = i % 2 === 0
              ? join(root, "node_modules", `pkg-${i % 40}`, `m${i}.js`)
              : join(root, "dist", `asset-${sequence % 80}.js`)
            writeFileSync(target, `write ${sequence++}\n`)
          }
          await new Promise((r) => setTimeout(r, 30))
        }
        await new Promise((r) => setTimeout(r, 3600))
        const buildDiagnostics = watcher.getDiagnostics()

        // 名字在构建目录里，但它是已跟踪文件：降频不能等于永不查询。
        const beforeTracked = buildDiagnostics.workspaceNotifications
        writeFileSync(join(root, "dist", "asset-0.js"), "tracked change\n")
        expect(await waitFor(() => watcher.getDiagnostics().workspaceNotifications > beforeTracked)).toBe(true)

        const cpu = process.cpuUsage(cpuBefore)
        const rssDelta = process.memoryUsage().rss - rssBefore
        watcher.destroy()
        await new Promise((r) => setTimeout(r, 80))
        const handleAfter = (process as unknown as { _getActiveHandles: () => unknown[] })._getActiveHandles().length
        const report = {
          seededDependencyFiles: created,
          save: saveDiagnostics,
          build: buildDiagnostics,
          cpuMs: Math.round((cpu.user + cpu.system) / 1000),
          rssDeltaKiB: Math.round(rssDelta / 1024),
          handleBaseline,
          handleAfterDestroy: handleAfter,
        }
        console.log("WORKSPACE_WATCH_BENCH " + JSON.stringify(report))
        expect(buildDiagnostics.workspaceNotifications).toBeGreaterThan(0)
        // 1.2 秒持续写入 + 3.6 秒尾随等待，通知数应远小于写入批次数（40）。
        expect(buildDiagnostics.workspaceNotifications).toBeLessThan(10)
        expect(handleAfter).toBeLessThanOrEqual(handleBaseline)
      } finally {
        watcher.destroy()
        try { rmSync(root, { recursive: true, force: true }) } catch { /* 基准不因清理失败掩盖结果 */ }
      }
    }, 120000)
  },
)
