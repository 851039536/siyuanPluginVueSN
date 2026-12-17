/**
 * Node.js 模块加载工具
 *
 * 在 Electron（思源笔记）环境中延迟加载 Node.js 模块，
 * 统一处理 try/catch 容错，避免在纯浏览器环境中报错。
 */

/** Node.js fs 模块类型 */
type NodeFS = typeof import("node:fs")
/** Node.js path 模块类型 */
type NodePath = typeof import("node:path")
/** Node.js os 模块类型 */
type NodeOS = typeof import("node:os")
/** Node.js child_process 模块类型 */
type NodeChildProcess = typeof import("node:child_process")
/** Node.js util 模块类型 */
type NodeUtil = typeof import("node:util")
/** Node.js crypto 模块类型 */
type NodeCrypto = typeof import("node:crypto")
/** Node.js stream 模块类型 */
type NodeStream = typeof import("node:stream")
/** Node.js http 模块类型 */
type NodeHttp = typeof import("node:http")
/** Node.js https 模块类型 */
type NodeHttps = typeof import("node:https")
/** Node.js process 模块类型 */
type NodeProcess = typeof import("node:process")

/** Electron shell 最小接口（仅声明本项目用到的方法） */
interface ElectronShell {
  openPath: (path: string) => Promise<string>
  openExternal: (url: string) => Promise<void>
  showItemInFolder: (path: string) => void
  trashItem?: (path: string) => Promise<void>
  moveItemToTrash?: (path: string) => boolean
}

/**
 * 校验 require 返回值确实可用。
 * 非 Electron 前端（移动端 / 浏览器）没有 window.require，插件的 require 垫片
 * 对 node:* 返回 undefined 而不抛错，仅靠 try/catch 会得到「非 null 但成员全空」的假模块。
 */
function isUsableModule<T extends object>(mod: T | undefined, members: Array<keyof T>): mod is T {
  if (!mod) return false
  return members.every((key) => typeof mod[key] === "function")
}

/** 获取 Node.js 文件系统模块 */
export function getNodeModules(): { fs: NodeFS, path: NodePath } | null {
  try {
    const fs = require("node:fs") as NodeFS
    const path = require("node:path") as NodePath
    if (!isUsableModule(fs, ["readFileSync"]) || !isUsableModule(path, ["isAbsolute"])) return null
    return {
      fs,
      path,
    }
  } catch {
    return null
  }
}

/** 获取 Node.js 子进程、操作系统和 util 模块 */
export function getNodeProcessModules(): { child_process: NodeChildProcess, os: NodeOS, util: NodeUtil } | null {
  try {
    const child_process = require("node:child_process") as NodeChildProcess
    const os = require("node:os") as NodeOS
    const util = require("node:util") as NodeUtil
    if (
      !isUsableModule(child_process, ["execFile"])
      || !isUsableModule(os, ["tmpdir"])
      || !isUsableModule(util, ["promisify"])
    ) {
      return null
    }
    return {
      child_process,
      os,
      util,
    }
  } catch {
    return null
  }
}

/** 获取 Node.js fs、path 和 os 模块 */
export function getNodeFsPathOs(): { fs: NodeFS, path: NodePath, os: NodeOS } | null {
  try {
    const fs = require("node:fs") as NodeFS
    const os = require("node:os") as NodeOS
    const path = require("node:path") as NodePath
    if (
      !isUsableModule(fs, ["readFileSync"])
      || !isUsableModule(path, ["isAbsolute"])
      || !isUsableModule(os, ["tmpdir"])
    ) {
      return null
    }
    return {
      fs,
      path,
      os,
    }
  } catch {
    return null
  }
}

/** 获取 Node.js crypto 模块 */
export function getNodeCrypto(): { crypto: NodeCrypto } | null {
  try {
    const crypto = require("node:crypto") as NodeCrypto
    if (!isUsableModule(crypto, ["createHash"])) return null
    return { crypto }
  } catch {
    return null
  }
}

/** 获取 Node.js stream 模块 */
export function getNodeStream(): { stream: NodeStream } | null {
  try {
    const stream = require("node:stream") as NodeStream
    if (!isUsableModule(stream, ["Readable"])) return null
    return { stream }
  } catch {
    return null
  }
}

/** 获取 Node.js stream/promises（用于带背压与错误传播的流式编排） */
export function getNodeStreamPromises(): { pipeline: typeof import("node:stream/promises").pipeline } | null {
  try {
    const module = require("node:stream/promises") as typeof import("node:stream/promises")
    if (typeof module.pipeline !== "function") return null
    return { pipeline: module.pipeline }
  } catch {
    return null
  }
}

/** 获取 Node.js zlib（仅用于兼容旧版 gzip 压缩包） */
export function getNodeZlib(): { zlib: typeof import("node:zlib") } | null {
  try {
    const zlib = require("node:zlib") as typeof import("node:zlib")
    if (!isUsableModule(zlib, ["createGunzip"])) return null
    return { zlib }
  } catch {
    return null
  }
}

/** 获取 Node.js http/https 模块（绕过浏览器 Mixed Content 限制的直连请求用） */
export function getNodeHttp(): { http: NodeHttp, https: NodeHttps } | null {
  try {
    const http = require("node:http") as NodeHttp
    const https = require("node:https") as NodeHttps
    if (!isUsableModule(http, ["request"]) || !isUsableModule(https, ["request"])) return null
    return {
      http,
      https,
    }
  } catch {
    return null
  }
}

/**
 * 读取 Node.js 环境变量。
 *
 * 走 `require("node:process")` 而不是全局 `process`：移动端等无 Node 环境里全局
 * `process` 不存在，直接访问会抛错；这里的 require 由 try/catch 与结构校验双重兜底。
 * 浏览器构建下 Vite 会把该模块换成空壳对象（`{}`），校验不到 `env` 即返回 undefined。
 */
export function getNodeEnv(name: string): string | undefined {
  try {
    const proc = require("node:process") as NodeProcess | undefined
    if (!proc || typeof proc.env !== "object" || proc.env === null) return undefined
    const value = proc.env[name]
    return typeof value === "string" && value ? value : undefined
  } catch {
    return undefined
  }
}

/** 读取当前 Node 进程基础信息（pid / execPath），无 Node 环境返回 null */
export function getNodeProcessInfo(): { pid: number, execPath: string } | null {
  try {
    const proc = require("node:process") as NodeProcess | undefined
    if (
      !proc
      || typeof proc.pid !== "number"
      || typeof proc.execPath !== "string"
    ) {
      return null
    }
    return {
      pid: proc.pid,
      execPath: proc.execPath,
    }
  } catch {
    return null
  }
}

/** 获取 Electron 模块（渲染进程 shell） */
export function getElectronModules(): { shell: ElectronShell } | null {
  try {
    const { shell } = (window as any).require("electron") as { shell: ElectronShell }
    return { shell }
  } catch {
    return null
  }
}

/**
 * 获取 Electron remote shell（经 IPC 转发到主进程执行）
 * 渲染进程 shell.trashItem 依赖主进程 FileOperation，新内核直接调用会抛
 * "Failed to create FileOperation instance"，必须走 @electron/remote 桥
 */
export function getElectronRemoteShell(): ElectronShell | null {
  if (typeof (window as any).require !== "function") {
    return null
  }
  try {
    const remote = (window as any).require("@electron/remote") as { shell: ElectronShell }
    if (remote?.shell) {
      return remote.shell
    }
  } catch {
    // 未内置 @electron/remote → 回退 electron.remote
  }
  try {
    const { remote } = (window as any).require("electron") as { remote?: { shell: ElectronShell } }
    if (remote?.shell) {
      return remote.shell
    }
  } catch {
    // 均不可用
  }
  return null
}
