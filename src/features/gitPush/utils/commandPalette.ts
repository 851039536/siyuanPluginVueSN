/**
 * 命令面板纯逻辑：命令模型、搜索匹配与选择移动。
 *
 * 组件只负责渲染与焦点；匹配、排序与键盘选择这些不依赖 Vue 的规则放在这里，便于 Node 单测。
 * 匹配口径对齐 See 的命令面板：空格分词（AND）、大小写不敏感、标题命中优先于关键词、
 * 支持子序列模糊匹配（先保证搜得到，再按连续 / 前缀 / 词边界加分排序）。
 */

/** 命令分组（空查询时按此顺序展示分组标题） */
export type CommandGroup = "view" | "action" | "config" | "project"

/** 一条可执行的命令（run 由调用方注入，面板只负责选中与触发） */
export interface PaletteCommand {
  id: string
  group: CommandGroup
  /** 分组标题（已本地化，组件直接展示；也参与匹配） */
  groupLabel: string
  title: string
  /** 额外匹配词（路径、英文别名等），不显示 */
  keywords?: readonly string[]
  /** Iconify 图标名（必须在离线图标子集内） */
  icon?: string
  /** 快捷键提示文本（仅展示；真实绑定由调用方负责） */
  shortcut?: string
  run: () => void
}

/** 标题命中权重最高：同样命中时标题匹配排在关键词/分组匹配之前 */
const TITLE_WEIGHT = 3
const KEYWORD_WEIGHT = 2
const GROUP_WEIGHT = 1

/**
 * 单个关键词对一个文本的匹配分。
 *
 * 0 = 不匹配。连续子串优先（前缀 > 词边界 > 位置靠后），其次子序列模糊匹配。
 * 文本与关键词都应已小写化（由 filterCommands 统一处理）。
 */
function scoreText(token: string, text: string): number {
  if (!token || !text) return 0
  const idx = text.indexOf(token)
  if (idx >= 0) {
    const boundary = idx === 0 || /[\s/\\:_\-.]/.test(text[idx - 1]!)
    return 1000 + (idx === 0 ? 200 : 0) + (boundary ? 100 : 0) - Math.min(idx, 100)
  }

  // 子序列：按顺序逐字查找，连续命中加分；首字符命中额外加分
  let pos = 0
  let score = 0
  let streak = 0
  let first = -1
  for (const ch of token) {
    const found = text.indexOf(ch, pos)
    if (found < 0) return 0
    if (first < 0) first = found
    if (found === pos) streak += 1
    else streak = 0
    score += 10 + streak * 4
    pos = found + 1
  }
  return score + (first === 0 ? 30 : 0)
}

/** 一组空格分词对一个命令的总分；任一词不命中即整条不命中 */
function scoreCommand(tokens: readonly string[], command: PaletteCommand): number {
  const title = command.title.toLowerCase()
  const group = command.groupLabel.toLowerCase()
  const keywords = (command.keywords ?? []).map(keyword => keyword.toLowerCase())
  let total = 0
  for (const token of tokens) {
    const titleScore = scoreText(token, title)
    let keywordScore = 0
    for (const keyword of keywords) {
      keywordScore = Math.max(keywordScore, scoreText(token, keyword))
    }
    const groupScore = scoreText(token, group)
    const best = Math.max(titleScore * TITLE_WEIGHT, keywordScore * KEYWORD_WEIGHT, groupScore * GROUP_WEIGHT)
    if (best <= 0) return 0
    total += best
  }
  return total
}

/**
 * 按查询过滤并排序命令。
 *
 * 空查询（含纯空白）返回原顺序——调用方据此决定是否按分组展示；
 * 非空查询按匹配分从高到低排序，同分保持原顺序（Array.sort 稳定，再以原索引兜底）。
 */
export function filterCommands(commands: readonly PaletteCommand[], query: string): PaletteCommand[] {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (tokens.length === 0) return [...commands]

  const scored: { command: PaletteCommand, index: number, score: number }[] = []
  commands.forEach((command, index) => {
    const score = scoreCommand(tokens, command)
    if (score > 0) scored.push({ command, index, score })
  })
  scored.sort((a, b) => b.score - a.score || a.index - b.index)
  return scored.map(item => item.command)
}

/**
 * 键盘选择移动：上下循环，current 为 -1（尚无选中）时向下落到首项、向上落到末项。
 * total 为 0 时返回 -1（调用方据此不执行任何命令）。
 */
export function moveSelection(current: number, delta: number, total: number): number {
  if (total <= 0) return -1
  const base = current < 0 ? (delta >= 0 ? -1 : 0) : current
  return ((base + delta) % total + total) % total
}
