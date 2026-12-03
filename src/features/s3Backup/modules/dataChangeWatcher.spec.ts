// src/features/s3Backup/modules/dataChangeWatcher.spec.ts — 增量检查监听器单元测试
import { join } from "node:path"
import { describe, expect, it, vi } from "vitest"
import { DataChangeWatcher, MAX_PENDING_PATHS } from "./dataChangeWatcher"
import { isRelevantNativeSyncFile } from "./nativeSyncScope"


const ROOT = join("/virtual", "workspace", "data")
const SKIP_DIRS = new Set(["temp", ".recycle", "filesys_status_check"])

/** 记录 watch 参数的可控 FSWatcher 替身：事件由测试手动 emit */
class FakeWatcher {
  closed = false
  private readonly listeners = new Map<string, () => void>()

  constructor(private readonly onEvent: (event: string, filename: unknown) => void) {}

  emit(filename: unknown): void {
    this.onEvent("change", filename)
  }

  on(event: string, callback: () => void): this {
    this.listeners.set(event, callback)
    return this
  }

  emitError(): void {
    this.listeners.get("error")?.()
  }

  close(): void {
    this.closed = true
  }
}

function setup(options: {
  failWatch?: boolean
  isRelevantPath?: (relativePath: string) => boolean
} = {}) {
  let created: FakeWatcher | null = null
  const watch = vi.fn((_root: string, _opts: unknown, callback: (event: string, filename: unknown) => void) => {
    if (options.failWatch) {
      throw new Error("ERR_FEATURE_UNAVAILABLE_ON_PLATFORM")
    }
    created = new FakeWatcher(callback)
    return created
  })
  const deps = {
    fs: { watch },
    path: { join },
    root: ROOT,
    skipDirs: SKIP_DIRS,
    isRelevantPath: options.isRelevantPath,
  }
  const watcher = new DataChangeWatcher(deps)
  return {
    watcher,
    watch,
    emit: (filename: unknown) => created?.emit(filename),
    emitError: () => created?.emitError(),
    get handle() {
      return created
    },
  }
}

describe("DataChangeWatcher.start", () => {
  it("以 recursive 模式监听 data/ 根目录", () => {
    const { watcher, watch } = setup()
    expect(watcher.start()).toBe(true)
    expect(watcher.active).toBe(true)
    expect(watch).toHaveBeenCalledTimes(1)
    expect(watch.mock.calls[0][0]).toBe(ROOT)
    expect(watch.mock.calls[0][1]).toEqual({ recursive: true })
  })

  it("监听不可用（平台不支持 / 网络盘）时返回 false 且不抛错，调用方据 active 降级", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const { watcher } = setup({ failWatch: true })
    expect(watcher.start()).toBe(false)
    expect(watcher.active).toBe(false)
    warn.mockRestore()
  })

  it("重复 start 复用同一句柄（幂等）", () => {
    const { watcher, watch } = setup()
    watcher.start()
    watcher.start()
    expect(watch).toHaveBeenCalledTimes(1)
  })

  it("句柄 error 事件会自我关闭（目录被删除 / 失效）", () => {
    const { watcher, emitError } = setup()
    watcher.start()
    emitError()
    expect(watcher.active).toBe(false)
  })
})

describe("DataChangeWatcher 事件收集", () => {
  it("收集变更路径并在 takePending 后清空", () => {
    const { watcher, emit } = setup()
    watcher.start()
    emit("storage/petal/a.sy")
    emit("assets/图片.png")
    const first = watcher.takePending()
    expect(first.paths.sort()).toEqual(["assets/图片.png", "storage/petal/a.sy"])
    expect(first.overflow).toBe(false)
    expect(first.lastEventAt).toBeGreaterThan(0)
    expect(watcher.takePending().paths).toEqual([])
  })

  it("跳过内核周期性写入的目录（否则「本地有未同步修改」永久为真）", () => {
    const { watcher, emit } = setup()
    watcher.start()
    emit("temp/a.sy")
    emit(".recycle/2026/a.sy")
    emit("filesys_status_check/check_consistency")
    emit("assets/a.png")
    expect(watcher.takePending().paths).toEqual(["assets/a.png"])
  })

  it("只收集参与思源同步的路径（视图状态 / 本地配置 / 隐藏文件 / 临时文件不计入）", () => {
    const { watcher, emit } = setup({ isRelevantPath: isRelevantNativeSyncFile })
    watcher.start()
    emit("storage/view-state.json")
    emit("storage/recent-doc.json")
    emit(".siyuan/conf.json")
    emit("assets/.hidden.png")
    emit("assets/a.png.tmp")
    emit("notes/a.sy")
    expect(watcher.takePending().paths).toEqual(["notes/a.sy"])
  })

  it("反斜杠与 Buffer 形态都能归一化，null 事件被忽略", () => {
    const { watcher, emit } = setup()
    watcher.start()
    emit("storage\\petal\\b.sy")
    emit(Buffer.from("assets/c.png"))
    emit(null)
    expect(watcher.takePending().paths.sort()).toEqual(["assets/c.png", "storage/petal/b.sy"])
  })

  it("同一文件反复写只占一个路径槽（按路径去重）", () => {
    const { watcher, emit } = setup()
    watcher.start()
    emit("assets/logo.png")
    emit("assets/logo.png")
    emit("assets/logo.png")
    expect(watcher.takePending().paths).toEqual(["assets/logo.png"])
  })

  it("超过路径上限后置 overflow 并清空集合（下次检查回退全量扫描）", () => {
    const { watcher, emit } = setup()
    watcher.start()
    for (let i = 0; i <= MAX_PENDING_PATHS; i++) {
      emit(`assets/${i}.png`)
    }
    const batch = watcher.takePending()
    expect(batch.overflow).toBe(true)
    expect(batch.paths).toEqual([])
    // overflow 是「一次性」信号：取走后复位，后续事件恢复正常收集
    expect(watcher.takePending().overflow).toBe(false)
  })
})

describe("DataChangeWatcher.stop", () => {
  it("关闭句柄并清空待核对状态（面板卸载 / 工作区切换）", () => {
    // 注意：handle 是 getter，必须整体持有 setup() 的返回值再取，
    // 解构会把 getter 在 start() 之前求值成 null
    const ctx = setup()
    ctx.watcher.start()
    ctx.emit("assets/a.png")
    ctx.watcher.stop()
    expect(ctx.handle?.closed).toBe(true)
    expect(ctx.watcher.active).toBe(false)
    expect(ctx.watcher.takePending().paths).toEqual([])
  })

  it("close 抛错不影响 stop 的幂等性", () => {
    const { watcher } = setup()
    watcher.start()
    const original = watcher as unknown as { watcher: { close: () => never } }
    original.watcher.close = () => {
      throw new Error("already closed")
    }
    expect(() => watcher.stop()).not.toThrow()
    expect(watcher.active).toBe(false)
  })
})
