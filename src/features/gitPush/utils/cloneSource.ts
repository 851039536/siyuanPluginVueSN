// 仓库链接克隆的纯规则：目录名、输入限制与日志脱敏（不依赖 Node，便于单测）

/** Windows 不允许作为文件名的字符；顺带拦住控制字符，避免目标路径越出父目录的展示结果 */
const INVALID_DIR_CHARS = /[<>:"/\\|?*\u0000-\u001f]/
/** Windows 保留设备名（带扩展名同样不可用） */
const RESERVED_DIR_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i

/** 取消克隆时统一使用 AbortError，让 UI 与普通克隆失败区分开 */
export function createCloneAbortError(): Error {
  const error = new Error("已取消克隆")
  error.name = "AbortError"
  return error
}

/** 把用户输入的仓库地址规范成可交给 git 的形式；非法输入直接拒绝，不尝试猜测 */
export function normalizeCloneUrl(raw: string): string {
  const url = raw.trim()
  if (!url) throw new Error("仓库链接不能为空")
  if (url.startsWith("-")) throw new Error("仓库链接不合法：不能以 \"-\" 开头")
  // ext:: 等 remote-helper 协议可以调用外部程序，不是普通仓库地址。仅放开常见传输协议。
  if (/^[a-z][a-z0-9+.-]*::/i.test(url)) throw new Error("仓库链接不支持该传输方式")
  const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(url)?.[1]?.toLowerCase()
  if (scheme && !["http", "https", "ssh", "git", "file"].includes(scheme)) {
    throw new Error("仓库链接仅支持 http、https、ssh、git 或 file 地址")
  }
  return url
}

/** 从仓库地址推导克隆子目录名；保留旧的 URL 末段规则，并补上 Windows 目录名限制 */
export function repoDirNameFromUrl(rawUrl: string): string {
  const url = normalizeCloneUrl(rawUrl)
  // 查询串和片段不参与目录名（带 token 的地址也不能把参数拼进文件夹名）
  const withoutSuffix = url.replace(/[?#].*$/, "")
  const trimmed = withoutSuffix.replace(/[\\/]+$/, "").replace(/\.git$/i, "")
  const name = trimmed.split(/[\\/:]/).pop() || ""
  if (!name) throw new Error("无法从链接解析仓库名")
  if (name === "." || name === ".." || name.length > 255) throw new Error("仓库目录名不合法")
  if (INVALID_DIR_CHARS.test(name) || /[ .]$/.test(name) || RESERVED_DIR_NAMES.test(name)) {
    throw new Error("仓库目录名在当前系统不可用，请改用可自定义目录名的克隆方式")
  }
  return name
}

/** 日志中可展示的地址：去掉 userinfo、查询串和片段，避免把令牌写进克隆日志 */
export function cloneUrlForDisplay(rawUrl: string): string {
  const url = normalizeCloneUrl(rawUrl)
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) {
    try {
      const parsed = new URL(url)
      parsed.username = ""
      parsed.password = ""
      parsed.search = ""
      parsed.hash = ""
      return parsed.toString()
    } catch {
      return "[仓库地址]"
    }
  }
  // SCP 形式（git@host:owner/repo.git）没有密码字段，用户名也通常是公开的固定值
  return url.replace(/[?#].*$/, "")
}

/** 替换 git 输出或错误里回显的原始地址，保留其余诊断文本 */
export function redactCloneOutput(text: string, rawUrl: string): string {
  const url = rawUrl.trim()
  if (!url) return text
  return text.split(url).join(cloneUrlForDisplay(url))
}
