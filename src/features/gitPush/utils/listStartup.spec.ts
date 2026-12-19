import { describe, expect, it } from "vitest"
import { initializeListStartup } from "./listStartup"

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => { resolve = done })
  return { promise, resolve }
}

describe("initializeListStartup", () => {
  it("先完成全部展示偏好，再加载项目，最后才放行列表", async () => {
    const prefs = deferred()
    const projects = deferred()
    const events: string[] = []

    const pending = initializeListStartup({
      loadPreferences: async () => {
        events.push("prefs:start")
        await prefs.promise
        events.push("prefs:done")
      },
      loadProjects: async () => {
        events.push("projects:start")
        await projects.promise
        events.push("projects:done")
      },
      markReady: () => { events.push("ready") },
    })

    await Promise.resolve()
    expect(events).toEqual(["prefs:start"])
    prefs.resolve()
    await Promise.resolve()
    await Promise.resolve()
    expect(events).toEqual(["prefs:start", "prefs:done", "projects:start"])
    projects.resolve()
    await pending
    expect(events).toEqual(["prefs:start", "prefs:done", "projects:start", "projects:done", "ready"])
  })

  it("偏好恢复失败时不加载项目，但仍放行列表避免永久停在加载态", async () => {
    const events: string[] = []
    await expect(initializeListStartup({
      loadPreferences: async () => {
        events.push("prefs")
        throw new Error("storage broken")
      },
      loadProjects: async () => { events.push("projects") },
      markReady: () => { events.push("ready") },
    })).rejects.toThrow("storage broken")
    expect(events).toEqual(["prefs", "ready"])
  })
})
