/**
 * 迷你 Cordis 行为 parity 测试（移植 NamiDSH tests/compat.ts 的 14 个场景）
 * 目标不是逐行对比输出，而是锁定同样的状态迁移与生命周期语义。
 */
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest"
import {
  Context,
  FiberState,
  Service,
  ValidationError,
} from "./index"

const tick = (ms = 20): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

const STATE_NAMES = ["PENDING", "LOADING", "ACTIVE", "FAILED", "DISPOSED", "UNLOADING"] as const

// 错误隔离场景会打印预期内错误：静音，避免测试输出被堆栈淹没
beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {})
  vi.spyOn(console, "warn").mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
})

function setup() {
  const app = new Context()
  const states: string[] = []
  app.on("internal/status", (fiber: any, oldState: number) => {
    states.push(`${fiber.name}:${STATE_NAMES[oldState]}->${STATE_NAMES[fiber.state]}`)
  })
  return { app, states }
}

/** 最小 Standard Schema */
function schema(check: (value: any) => string | undefined) {
  return {
    "~standard": {
      version: 1,
      vendor: "test",
      validate: (value: any) => {
        const message = check(value)
        return message ? { issues: [{ message }] } : { value }
      },
    },
  }
}

describe("cordis 内核 parity", () => {
  it("01 插件异步加载：ctx.plugin() 先返回，apply 之后执行", async () => {
    const { app } = setup()
    const order: string[] = []
    app.plugin({
      name: "hello",
      apply: () => {
        order.push("apply")
      },
    })
    order.push("returned")
    await tick()

    expect(order).toEqual(["returned", "apply"])
  })

  it("02 依赖等待：先挂消费者，提供者到位后自动启动", async () => {
    const { app } = setup()
    const seen: string[] = []
    const consumer = app.plugin({
      name: "consumer",
      inject: ["db"],
      apply: (ctx: any) => {
        seen.push(ctx.db.name)
      },
    })
    await tick()
    expect(consumer.ctx.fiber.state).toBe(FiberState.PENDING)
    expect(seen).toEqual([])

    app.plugin({
      name: "provider",
      apply: (ctx: any) => {
        ctx.provide("db", { name: "sqlite" })
      },
    })
    await tick()
    expect(seen).toEqual(["sqlite"])
    expect(consumer.ctx.fiber.state).toBe(FiberState.ACTIVE)
  })

  it("03 拔掉提供者：消费者先清理，且清理时仍能用服务", async () => {
    const { app } = setup()
    const cleanup: string[] = []
    const provider = app.plugin({
      name: "provider",
      apply: (ctx: any) => {
        ctx.provide("db", { name: "sqlite" })
      },
    })
    app.plugin({
      name: "consumer",
      inject: ["db"],
      apply: (ctx: any) => {
        ctx.effect(() => () => {
          cleanup.push(ctx.db.name)
        })
      },
    })
    await tick()
    await provider.dispose()
    await tick()

    expect(cleanup).toEqual(["sqlite"])
    expect(app.get("db")).toBeUndefined()
  })

  it("04 同名服务冲突：后挂的进入 FAILED，原服务不受影响", async () => {
    const { app } = setup()
    app.plugin({
      name: "a",
      apply: (ctx: any) => {
        ctx.provide("db", "A")
      },
    })
    await tick()

    const b = app.plugin({
      name: "b",
      apply: (ctx: any) => {
        ctx.provide("db", "B")
      },
    })

    await expect(b).rejects.toThrow(/has been registered/)
    expect(app.get("db")).toBe("A")
    expect(b.ctx.fiber.state).toBe(FiberState.FAILED)
  })

  it("05 更新配置：提供者重启，消费者跟着用新服务重启", async () => {
    const { app } = setup()
    const seen: string[] = []
    const provider = app.plugin({
      name: "llm",
      apply: (ctx: any, config: any) => {
        ctx.provide("llm", { model: config.model })
      },
    }, { model: "flash" })
    app.plugin({
      name: "loop",
      inject: ["llm"],
      apply: (ctx: any) => {
        seen.push(ctx.llm.model)
      },
    })
    await tick()
    expect(seen).toEqual(["flash"])

    await provider.ctx.fiber.update({ model: "pro" })
    await tick()
    expect(seen).toEqual(["flash", "pro"])
  })

  it("06 错误隔离：apply 抛错只影响自己", async () => {
    const { app } = setup()
    const good: string[] = []
    const bad = app.plugin({
      name: "bad",
      async apply() {
        await tick(1)
        throw new Error("boom")
      },
    })
    app.plugin({
      name: "good",
      apply: () => {
        good.push("ok")
      },
    })

    await expect(bad).rejects.toThrow("boom")
    await tick()
    expect(good).toEqual(["ok"])
    expect(bad.ctx.fiber.state).toBe(FiberState.FAILED)
  })

  it("07 配置校验失败：抛 ValidationError", async () => {
    const { app } = setup()
    const plugin = app.plugin({
      name: "cfg",
      Config: schema((value) => (value?.port ? undefined : "port is required")),
      apply() {},
    }, {})

    await expect(plugin).rejects.toBeInstanceOf(ValidationError)
  })

  it("08 Service 类：static inject + Config + 异步 init", async () => {
    const { app } = setup()
    class Store extends Service {
      constructor(ctx: any) {
        super(ctx, "store")
      }
    }
    class Loop extends Service {
      static inject = ["store"]
      static Config = schema((value) => (typeof value?.max === "number" ? undefined : "max must be number"))
      max: number
      initialized = false

      constructor(ctx: any, config: any) {
        super(ctx, "loop")
        this.max = config.max
      }

      async [Service.init](): Promise<void> {
        await tick(1)
        this.initialized = true
      }
    }
    app.plugin(Loop, { max: 3 })
    app.plugin(Store)
    await tick(40)

    expect((app as any).loop.max).toBe(3)
    expect((app as any).loop.initialized).toBe(true)
  })

  it("09 五种事件：emit / serial / bail / parallel / waterfall", async () => {
    const { app } = setup()
    const logs: string[] = []
    app.plugin({
      name: "listeners",
      apply(ctx: any) {
        ctx.on("greet", (who: string) => logs.push(`emit:${who}`))
        ctx.on("pick", () => undefined)
        ctx.on("pick", () => "second")
        ctx.on("pick", () => "third")
        ctx.on("job", async () => {
          await tick(1)
          logs.push("parallel")
        })
        ctx.on("exec", (cmd: string, next: () => string) => (cmd === "rm" ? "blocked" : next()))
        ctx.on("exec", (_cmd: string, next: () => string) => next().toUpperCase())
      },
    })
    await tick()

    app.emit("greet", "nami")
    expect(app.bail("pick")).toBe("second")
    await expect(app.serial("pick")).resolves.toBe("second")
    await app.parallel("job")
    expect(app.waterfall("exec", "rm", (cmd: string) => `ran ${cmd}`)).toBe("blocked")
    expect(app.waterfall("exec", "ls", (cmd: string) => `ran ${cmd}`)).toBe("RAN LS")
    expect(logs).toEqual(["emit:nami", "parallel"])
  })

  it("10 卸载插件：监听自动取消", async () => {
    const { app } = setup()
    let count = 0
    const plugin = app.plugin({
      name: "listener",
      apply: (ctx: any) => {
        ctx.on("ping", () => {
          count++
        })
      },
    })
    await tick()

    app.emit("ping")
    expect(count).toBe(1)
    await plugin.dispose()
    app.emit("ping")
    expect(count).toBe(1)
  })

  it("11 嵌套插件：父插件卸载，子插件一起卸载", async () => {
    const { app } = setup()
    const cleanup: string[] = []
    const parent = app.plugin({
      name: "parent",
      apply(ctx: any) {
        ctx.plugin({
          name: "child",
          apply: () => () => cleanup.push("child"),
        })
        return () => cleanup.push("parent")
      },
    })
    await tick()
    await parent.dispose()
    await tick()

    expect(cleanup).toEqual(["parent", "child"])
  })

  it("12 没 inject 的服务读不到，ctx.get 可以", async () => {
    const { app } = setup()
    app.plugin({
      name: "p",
      apply: (ctx: any) => {
        ctx.provide("secret", 42)
      },
    })
    await tick()

    const errors: string[] = []
    app.plugin({
      name: "q",
      apply: (ctx: any) => {
        try {
          void ctx.secret
        } catch (error: any) {
          errors.push(error.message)
        }
        expect(ctx.get("secret")).toBe(42)
      },
    })
    await tick()
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain("cannot get property")
  })

  it("13 ctx.inject：可选依赖到齐才执行", async () => {
    const { app } = setup()
    const seen: string[] = []
    app.plugin({
      name: "main",
      apply(ctx: any) {
        ctx.inject(["cache"], (child: any) => {
          seen.push(child.cache)
        })
      },
    })
    await tick()
    expect(seen).toEqual([])

    app.plugin({
      name: "cache",
      apply: (ctx: any) => {
        ctx.provide("cache", "redis")
      },
    })
    await tick()
    expect(seen).toEqual(["redis"])
  })

  it("14 异步 effect：加载完成后再卸载，清理函数被执行", async () => {
    const { app } = setup()
    const logs: string[] = []
    const plugin = app.plugin({
      name: "conn",
      apply(ctx: any) {
        ctx.effect(async () => {
          await tick(1)
          logs.push("open")
          return () => logs.push("close")
        })
      },
    })
    await tick(25)
    expect(logs).toEqual(["open"])

    await plugin.dispose()
    await tick()
    expect(logs).toEqual(["open", "close"])
  })
})
