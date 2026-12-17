/**
 * 视频管理器的 Node 运行时适配层。
 *
 * 所有文件/子进程能力都在调用时经统一入口获取，浏览器或移动端拿不到时返回 null，
 * 由上层给出本地化错误，而不是在模块加载阶段直接引用 node:*。
 */
import { getNodeCrypto } from "@/utils/nodeModules"
import { getNodeFsPathOs, getNodeModules } from "@/utils/nodeModules"
import { getNodeStreamPromises, getNodeZlib } from "@/utils/nodeModules"

export interface VideoRuntime {
  fs: typeof import("node:fs")
  path: typeof import("node:path")
  os: typeof import("node:os")
  crypto: typeof import("node:crypto")
  pipeline: typeof import("node:stream/promises").pipeline
  zlib: typeof import("node:zlib")
}

/** 获取桌面端可用的视频处理运行时；任一必需模块缺失即返回 null。 */
export function getVideoRuntime(): VideoRuntime | null {
  const fsPathOs = getNodeFsPathOs()
  const modules = getNodeModules()
  const crypto = getNodeCrypto()
  const streams = getNodeStreamPromises()
  const zlib = getNodeZlib()
  if (!fsPathOs || !modules || !crypto || !streams || !zlib) return null
  return {
    fs: modules.fs,
    path: modules.path,
    os: fsPathOs.os,
    crypto: crypto.crypto,
    pipeline: streams.pipeline,
    zlib: zlib.zlib,
  }
}
