/** 操作日志 - 桌面端 Node 文件系统适配与数据目录解析。 */
import type { Plugin } from "siyuan"
import type { OperationLogFileSystem } from "./segmentStore"
import {
  NdjsonOperationLogStore,
} from "./segmentStore"
import { getNodeModules } from "@/utils/nodeModules"
import { resolvePluginDataDir } from "@/utils/pluginDataDir"

class NodeOperationLogFileSystem implements OperationLogFileSystem {
  constructor(
    private readonly fs: typeof import("node:fs"),
  ) {}

  async mkdir(dir: string): Promise<void> {
    await this.fs.promises.mkdir(dir, { recursive: true })
  }

  async readDir(dir: string): Promise<string[]> {
    return this.fs.promises.readdir(dir)
  }

  async readText(path: string): Promise<string> {
    return this.fs.promises.readFile(path, "utf8")
  }

  async appendText(path: string, text: string): Promise<void> {
    await this.fs.promises.appendFile(path, text, "utf8")
  }

  async statSize(path: string): Promise<number | null> {
    try {
      const stat = await this.fs.promises.stat(path)
      return stat.isFile() ? stat.size : null
    } catch {
      return null
    }
  }

  async remove(path: string): Promise<void> {
    try {
      await this.fs.promises.unlink(path)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
    }
  }
}

/**
 * 创建生产存储。Node 能力或插件数据目录不可用时抛错，由服务改为"仅内存"
 * 健康状态并在后续写入时重试加载，不阻断任何功能。
 */
export async function createNodeOperationLogStore(plugin: Plugin): Promise<NdjsonOperationLogStore> {
  const node = getNodeModules()
  if (!node) throw new Error("当前环境不支持本机文件写入")
  const dataDir = await resolvePluginDataDir(plugin)
  if (!dataDir) throw new Error("无法解析插件数据目录")
  const files = new NodeOperationLogFileSystem(node.fs)
  const dir = node.path.join(dataDir, "operation-log")
  return new NdjsonOperationLogStore(files, dir)
}
