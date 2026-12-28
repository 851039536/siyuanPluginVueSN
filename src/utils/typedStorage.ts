/**
 * 类型安全的存储槽
 * 将 key + type + defaultValue 绑定为单一实体，消除重复的 save/load 样板代码
 *
 * 用法：
 *   const font = new TypedStorage<FontSettings>(storage, "font-settings", DEFAULT_FONT);
 *   await font.save(settings);
 *   const data = await font.loadOrDefault();
 */
import { PluginStorage } from "./pluginStorage"

export class TypedStorage<T> {
  private _storage: PluginStorage
  private _key: string
  private _defaultValue: T | undefined

  constructor(storage: PluginStorage, key: string, defaultValue?: T) {
    this._storage = storage
    this._key = key
    this._defaultValue = defaultValue
  }

  /** 保存数据 */
  async save(data: T): Promise<boolean> {
    return this._storage.save(this._key, data)
  }

  /**
   * 保存数据，仅在写入失败（save 返回 false）时抛错。
   * PluginStorage.save() 失败只返回 false（不抛），需要「失败即异常」语义（回滚 / 错误提示）的
   * 调用方用本方法；普通写入仍用 {@link save} 以保持 boolean 返回契约。
   * 若底层 save 自身抛错，则原样透传，不替换成写入失败文案。
   * @param message 失败时抛出的错误文案；缺省使用带 key 的通用文案
   */
  async saveOrThrow(data: T, message?: string): Promise<void> {
    const ok = await this.save(data)
    if (!ok) {
      throw new Error(message ?? `[TypedStorage] 数据写入失败（key="${this._key}"）`)
    }
  }

  /** 加载数据，不存在返回 null */
  async load(): Promise<T | null> {
    return this._storage.load<T>(this._key)
  }

  /**
   * 加载数据并**区分「键不存在」与「读取失败」**（见 PluginStorage.loadSafe）。
   * 供一次性迁移等「错判代价高」的场景使用；普通读取用 {@link loadOrDefault} 即可。
   */
  async loadSafe(): Promise<{ ok: true, value: T | null } | { ok: false, error: unknown }> {
    return this._storage.loadSafe<T>(this._key)
  }

  /**
   * 加载数据，若不存在则返回默认值
   * 对象类型会与默认值进行浅合并（{ ...defaultValue, ...saved }），
   * 确保新增字段有默认值兜底
   * 数组/对象类型会校验返回值的类型，类型不匹配时回退到默认值
   */
  async loadOrDefault(): Promise<T> {
    const data = await this._storage.load<T>(this._key)
    // 数据不存在时返回默认值
    if (data === null || data === undefined) {
      return this._getDefault()
    }
    // 默认值是布尔时，兼容思源 loadData 将原始值以字符串（"true"/"false"）返回的情况
    // （saveData 对非对象类型直接写入原始文本，读回可能得到字符串，"false" 为真值会导致状态误判）
    if (typeof this._defaultValue === "boolean") {
      if (typeof data === "boolean") return data
      if (data === "true" as unknown as T) return true as unknown as T
      if (data === "false" as unknown as T) return false as unknown as T
      console.warn(`[TypedStorage] key="${this._key}" 存储的数据不是布尔值，已回退到默认值`)
      return this._getDefault()
    }
    // 默认值是数字时同理，字符串数字归一化为 number
    if (typeof this._defaultValue === "number") {
      if (typeof data === "number") return data
      const n = Number(data)
      if (typeof data === "string" && data.trim() !== "" && !Number.isNaN(n)) {
        return n as unknown as T
      }
      console.warn(`[TypedStorage] key="${this._key}" 存储的数据不是数字，已回退到默认值`)
      return this._getDefault()
    }
    // 默认值是数组时，校验当前值是否为数组
    if (this._defaultValue !== undefined && Array.isArray(this._defaultValue)) {
      if (!Array.isArray(data)) {
        console.warn(`[TypedStorage] key="${this._key}" 存储的数据不是数组，已回退到默认值`)
        return this._getDefault()
      }
      return data
    }
    // 默认值是对象时，先校验当前值同为对象再浅合并（防止损坏数据把字符/索引混入对象）
    if (
      this._defaultValue !== undefined
      && typeof this._defaultValue === "object"
      && this._defaultValue !== null
    ) {
      if (typeof data !== "object" || Array.isArray(data)) {
        console.warn(`[TypedStorage] key="${this._key}" 存储的数据不是对象，已回退到默认值`)
        return this._getDefault()
      }
      return {
        ...this._defaultValue,
        ...data,
      } as T
    }
    return data
  }

  /** 获取默认值的独立副本（数组/对象为浅拷贝，嵌套引用仍共享） */
  private _getDefault(): T {
    if (this._defaultValue === undefined) {
      console.warn(`[TypedStorage] key="${this._key}" 未提供默认值，loadOrDefault 将返回 undefined`)
      return undefined as unknown as T
    }
    if (Array.isArray(this._defaultValue)) {
      return [...this._defaultValue] as unknown as T
    }
    if (typeof this._defaultValue === "object" && this._defaultValue !== null) {
      return { ...this._defaultValue } as T
    }
    return this._defaultValue
  }

  /** 删除数据 */
  async remove(): Promise<boolean> {
    return this._storage.remove(this._key)
  }

  /** 检查数据是否存在 */
  async exists(): Promise<boolean> {
    return this._storage.exists(this._key)
  }
}
