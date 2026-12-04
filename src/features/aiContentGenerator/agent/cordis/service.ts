// 对应 NamiDSH packages/cordis/src/service.ts（MIT）
// 服务基类：class Xxx extends Service { static inject = [...]; constructor(ctx, config) { super(ctx, "xxx") } }

import type { Context } from "./context"
import { symbols } from "./utils"

export abstract class Service {
  /** 可选的异步启动钩子：async [Service.init]() { ... }，框架会等它完成 */
  static readonly init: typeof symbols.init = symbols.init
  static readonly config: typeof symbols.config = symbols.config

  ctx: Context
  name: string

  constructor(ctx: Context, name?: string) {
    name ??= (this.constructor as any).provide as string
    this.ctx = ctx
    this.name = name as string
    // 构造时就把自己注册成服务；所在插件停止时自动下线
    ctx.provide(name as string, this)
  }
}
