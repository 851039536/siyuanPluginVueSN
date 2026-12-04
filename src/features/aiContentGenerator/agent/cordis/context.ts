// 对应 NamiDSH packages/cordis/src/context.ts（MIT）
// Context：插件看到的「世界」。根 ctx 是一个 Proxy，每个插件拿到一个继承自父 ctx 的子 ctx

import type { EventOptions } from "./events"
import { EventsService } from "./events"
import { Fiber } from "./fiber"
import type { Logger } from "./logger"
import { createLogger } from "./logger"
import { ReflectService } from "./reflect"
import type { Inject, Plugin } from "./registry"
import { RegistryService } from "./registry"

export class Context {
  root!: this
  fiber!: Fiber
  events!: EventsService
  reflect!: ReflectService
  registry!: RegistryService
  logger!: Logger

  /** 创建根 ctx，装好四个内置服务 */
  constructor() {
    const self = new Proxy<this>(this, ReflectService.handler as ProxyHandler<this>)
    this.root = self
    this.logger = createLogger()
    this.fiber = new Fiber(self, {}, Object.create(null), null)
    this.reflect = new ReflectService(self)
    this.registry = new RegistryService()
    this.events = new EventsService()
    return self
  }

  /** 子 ctx：原型继承当前 ctx，再加上自己的属性（比如 fiber）。父 ctx 不受影响 */
  extend(meta: object = {}): this {
    const self = Object.create(this) as this
    for (const prop of Reflect.ownKeys(meta)) {
      Object.defineProperty(self, prop, Reflect.getOwnPropertyDescriptor(meta, prop)!)
    }
    return self
  }

  // ---------- 真 Cordis 用 mixin 从各服务挂过来，这里直接写成方法 ----------

  /** 挂载插件 */
  plugin(plugin: Plugin, config?: any): ReturnType<RegistryService["plugin"]> {
    return this.registry.plugin(this, plugin, config)
  }

  /** 声明依赖并在依赖到齐后执行 callback（一个匿名子插件） */
  inject(deps: Inject, callback: any): ReturnType<RegistryService["plugin"]> {
    return this.registry.inject(this, deps, callback)
  }

  /** 提供服务 */
  provide(name: string, value?: any): any {
    return this.reflect.provide(this, name, value)
  }

  /** 按名字取服务（不需要 inject，取不到返回 undefined）。适合可选依赖 */
  get(name: string): any {
    return this.reflect.get(name)
  }

  /** 注册副作用 */
  effect(execute: () => any, label?: string): any {
    return this.fiber.effect(execute, label)
  }

  on(name: string, listener: (...args: any[]) => any, options?: boolean | EventOptions): any {
    return this.events.on(this, name, listener, options)
  }

  emit(...args: any[]): void {
    return this.events.emit(...args)
  }

  parallel(...args: any[]): Promise<void> {
    return this.events.parallel(...args)
  }

  serial(...args: any[]): Promise<any> {
    return this.events.serial(...args)
  }

  bail(...args: any[]): any {
    return this.events.bail(...args)
  }

  waterfall(...args: any[]): any {
    return this.events.waterfall(...args)
  }
}
