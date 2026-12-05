// 仓库链接 + Git 远程的合并行模型（编辑弹窗「仓库链接与 Git 远程」区块）
//
// 两个 composable 各产出一套行（手填链接 / 实测远程），数据源与持久化语义不同不能硬并；
// 这里只在视图层把它们配对成「一行一个平台」，让用户在同一行看到同一平台的两个位置。
import type { RemoteRowItem } from "../components/common/EditableRemoteList.vue"
import type { PlatformKey } from "../types/meta"
import { PLATFORM_META } from "../types/meta"

/** 合并行里的单个位置（手填链接 / 实测远程） */
export interface RemoteLinkSlot {
  /** 展示的 URL（空串 = 该位置未配置） */
  url: string
  /** Git 远程名（仅远程位置有意义；链接位置回填平台 key） */
  name: string
}

/** 合并区块的单行：一个平台，或一条未归属任何平台的远程 */
export interface RemoteLinkRowView {
  /** 行标识：平台 key；未归属平台的远程用自己的远程名 */
  key: string
  /** platform = 平台行（两个位置都可能存在）；extra = 仅远程的兜底行 */
  kind: "platform" | "extra"
  /** 平台 key（extra 行为空串，此时没有手填链接位置） */
  platform: PlatformKey | ""
  /** 展示名（平台行用平台 label，extra 行用远程名） */
  name: string
  icon?: string
  /** 手填链接位置（extra 行恒为 null：链接本身是平台概念） */
  link: RemoteLinkSlot | null
  /** 实测远程位置（null = 尚未检测到 / 尚未添加） */
  remote: RemoteLinkSlot | null
}

/**
 * 远程行归属哪个平台。
 *
 * 为什么按 label + icon 比对：useProjectRemotes 已把检测到的平台标志投影成统一 label/icon
 * （见 utils/platform.ts 的 resolveRemotePlatform），行对象上不再保留 isGithub 等标志；
 * 两处同时相等才算命中，避免「远程名恰好叫 GitHub」这类自建远程被误判成平台。
 */
export function resolveRemoteRowPlatform(row: RemoteRowItem): typeof PLATFORM_META[number] | undefined {
  return PLATFORM_META.find((pl) => pl.label === row.name && pl.icon === row.icon)
}

/** 远程行是否属于指定平台（优先按平台投影，未识别时回退远程名等于平台 key） */
function isRemoteOfPlatform(row: RemoteRowItem, key: PlatformKey): boolean {
  const matched = resolveRemoteRowPlatform(row)
  return matched ? matched.key === key : row.key === key
}

/**
 * 把两套行合并成按平台成对的行视图。
 *
 * 配对规则：
 * - 平台顺序以 PLATFORM_META 为准，只在「链接或远程至少有一个」时出行（空平台走添加行，不占位）；
 * - 同一平台有多条远程时，第一条进平台行，其余降级为 extra 行（用远程名展示），保证没有一条远程被吞掉；
 * - 未归属平台的远程（origin / upstream 等）按检测顺序追加为 extra 行。
 *
 * @param linkRows useRepoLinks.rows —— 已配置的手填链接
 * @param remoteRows useProjectRemotes.rows —— .git/config 实测远程
 * @returns 按展示顺序排列的合并行；两侧都为空时返回空数组（由调用方渲染空态）
 */
export function buildRemoteLinkRows(
  linkRows: RemoteRowItem[],
  remoteRows: RemoteRowItem[],
): RemoteLinkRowView[] {
  const rows: RemoteLinkRowView[] = []
  const paired = new Set<string>()

  for (const pl of PLATFORM_META) {
    const link = linkRows.find((r) => r.key === pl.key)
    const remote = remoteRows.find((r) => !paired.has(r.key) && isRemoteOfPlatform(r, pl.key))
    if (!link && !remote) {
      continue
    }
    if (remote) {
      paired.add(remote.key)
    }
    rows.push({
      key: pl.key,
      kind: "platform",
      platform: pl.key,
      name: pl.label,
      icon: pl.icon,
      link: link ? { url: link.url, name: pl.key } : null,
      remote: remote ? { url: remote.url, name: remote.key } : null,
    })
  }

  // 兜底行：没被平台行认领的远程（自定义远程名 / 同平台的第二条远程）仍然逐条可见、可删可复制
  for (const r of remoteRows) {
    if (paired.has(r.key)) {
      continue
    }
    rows.push({
      key: r.key,
      kind: "extra",
      platform: "",
      name: r.key,
      icon: r.icon,
      link: null,
      remote: { url: r.url, name: r.key },
    })
  }

  return rows
}

/**
 * 两个远程地址是否指向同一个仓库。
 * 忽略大小写、末尾斜杠与 `.git` 后缀——用户手填的地址与 `.git/config` 里的地址常有一两处写法差异。
 */
export function sameRemoteUrl(a: string, b: string): boolean {
  const norm = (s: string): string =>
    s.trim()
      .replace(/\/+$/, "")
      .replace(/\.git$/i, "")
      .toLowerCase()
  if (!norm(a) || !norm(b)) {
    return false
  }
  return norm(a) === norm(b)
}

/** 自动配置远程的决策结果 */
export type RemoteConfigPlan =
  /** 已有远程指向同一地址：不写入，直接复用 */
  | { action: "reuse", name: string }
  /** 该平台名未被占用：用 `name` 新建远程 */
  | { action: "add", name: string }
  /** 同名远程已指向别的地址：不覆盖，交用户决定 */
  | { action: "conflict", name: string }

/**
 * 决定「手填链接」要不要落到 `.git/config`。
 *
 * 判据顺序（前一条命中即停）：
 * 1. 已有任意远程指向同一地址 → reuse（同仓库换个远程名没有意义，重建只会多一条重复项）；
 * 2. 平台名未被占用 → add；
 * 3. 同名远程指向别的地址 → conflict（**绝不覆盖**，覆盖会静默改掉 push 目标）。
 *
 * @param remoteRows useProjectRemotes.rows —— 当前实测远程
 * @param platformKey 平台 key，同时用作默认远程名
 * @param url 手填链接地址
 */
export function planRemoteConfig(
  remoteRows: RemoteRowItem[],
  platformKey: string,
  url: string,
): RemoteConfigPlan {
  const sameUrl = remoteRows.find((r) => sameRemoteUrl(r.url, url))
  if (sameUrl) {
    return { action: "reuse", name: sameUrl.key }
  }
  const sameName = remoteRows.find((r) => r.key === platformKey)
  if (sameName) {
    return { action: "conflict", name: platformKey }
  }
  return { action: "add", name: platformKey }
}

/** 行内写入远程的决策结果（编辑本行地址与「配置远程」按钮共用） */
export type RowRemoteWritePlan =
  /** 目标地址已就位，无需写 .git/config */
  | { action: "none" }
  /** 改写本行已配对的那条远程（git remote set-url） */
  | { action: "update", name: string }
  /** 本行还没有远程，按平台名新建 */
  | { action: "add", name: string }
  /** 平台名已被另一条指向别处的远程占用，不覆盖 */
  | { action: "conflict", name: string }

/**
 * 单行「写入远程」的决策。
 *
 * 与 planRemoteConfig 的分工：
 * - 本行**已有配对的实测远程**时，用户改的就是这一行显示的地址 ⇒ update 直接改写它。
 *   不再套「同名远程指向别处就判冲突」：合并成一行一个地址后，最常见的动作
 *   （把 cnb 行的地址换成新仓库）原本会被判冲突而静默不改，用户感知就是「远程配置不了」。
 * - 本行**没有配对远程**时才走新增：同地址复用、同名冲突、否则按平台名新建。
 *
 * @param pairedRemote 本行已配对的实测远程（无则 null）
 * @param remoteRows 当前实测远程列表（仅新增分支使用）
 * @param platform 平台 key（同时用作新增远程的默认名）
 * @param url 本行地址（已 trim）
 */
export function planRowRemoteWrite(
  pairedRemote: RemoteLinkSlot | null,
  remoteRows: RemoteRowItem[],
  platform: string,
  url: string,
): RowRemoteWritePlan {
  if (pairedRemote) {
    return sameRemoteUrl(pairedRemote.url, url)
      ? { action: "none" }
      : { action: "update", name: pairedRemote.name }
  }
  if (!platform) {
    return { action: "none" }
  }
  const plan = planRemoteConfig(remoteRows, platform, url)
  if (plan.action === "reuse") {
    return { action: "none" }
  }
  return plan.action === "conflict"
    ? { action: "conflict", name: plan.name }
    : { action: "add", name: plan.name }
}

/**
 * 行内两个位置的地址是否不一致（都不为空且指向不同仓库）。
 * 只用于给「按链接更新远程」按钮做提示，不参与写入决策。
 */
export function isRemoteUrlMismatch(linkUrl: string, remoteUrl: string): boolean {
  if (!linkUrl || !remoteUrl) {
    return false
  }
  return !sameRemoteUrl(linkUrl, remoteUrl)
}
