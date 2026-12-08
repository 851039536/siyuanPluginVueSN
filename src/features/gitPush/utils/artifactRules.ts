// 产物目录规则：语言/IDE 的构建输出目录清单与路径匹配（纯函数，无运行时依赖）
//
// 为什么单独成文件：大文件体检的「规则勾选」、清理计划的 --delete-folders、
// 脚本扫描的目录跳过都需要同一份清单。原先 RepoOps 与 scriptScan 各写一份，
// 容易一边加了 node_modules 另一边忘了。
//
// 匹配口径：按 git 路径的 `/` 切段，只比较**目录段**（不含最后一段文件名），
// UI 匹配大小写不敏感（Windows 用户预期）。
//
// 但传给 BFG 的目录名必须保留**真实大小写**：BFG 1.15 的 --delete-folders 区分大小写
// （实测 `{library}` 删不掉 Unity 的 `Library/`，且退出码仍为 0）。因此清单里存规范大小写，
// artifactFolderGlobs 会在拿到仓库实际路径时优先采用仓库里的大小写。
import { BFG_DELETE_GLOB_LIMIT } from "./repoClean"

/** 规则风险级别：risky 的目录常被有意提交（vendor、IDE 配置等），UI 默认折叠 */
export type ArtifactRuleRisk = "normal" | "risky"

export interface ArtifactRule {
  id: string
  /** i18n 键（必须是字面量，禁止 `repoCleanRule${id}` 拼接，否则覆盖率护栏扫不到） */
  labelKey: string
  /** 目录名：真实大小写（匹配不区分大小写；传给 BFG 时保留此大小写） */
  dirNames: readonly string[]
  risky?: boolean
}

/** 大文件区块 → 父面板的批量删除载荷（rows 可以为空，仅目录规则也合法） */
export interface BlobRuleSelection {
  /** 已应用规则对应的 BFG --delete-folders 目录名（已去重） */
  folderGlobs: string[]
}

/** 规则真源：新增目录只改这里 */
export const ARTIFACT_RULES: readonly ArtifactRule[] = [
  {
    id: "dotnet",
    labelKey: "repoCleanRuleDotnet",
    dirNames: ["bin", "obj", ".vs", "packages", ".nuget"],
  },
  {
    id: "js",
    labelKey: "repoCleanRuleJs",
    dirNames: [
      "node_modules",
      "dist",
      "coverage",
      ".next",
      ".nuxt",
      ".turbo",
      ".parcel-cache",
      ".svelte-kit",
      "storybook-static",
    ],
  },
  {
    id: "jvm",
    labelKey: "repoCleanRuleJvm",
    dirNames: ["target", ".gradle"],
  },
  {
    id: "python",
    labelKey: "repoCleanRulePython",
    dirNames: ["__pycache__", ".venv", "venv", ".pytest_cache", ".mypy_cache", ".tox"],
  },
  {
    id: "unity",
    labelKey: "repoCleanRuleUnity",
    dirNames: ["Library", "Temp", "Logs"],
  },
  {
    id: "unreal",
    labelKey: "repoCleanRuleUnreal",
    dirNames: ["Binaries", "Intermediate", "Saved", "DerivedDataCache"],
  },
  {
    id: "flutter",
    labelKey: "repoCleanRuleFlutter",
    dirNames: [".dart_tool"],
  },
  {
    id: "cpp",
    labelKey: "repoCleanRuleCpp",
    dirNames: [
      "CMakeFiles",
      "cmake-build-debug",
      "cmake-build-release",
      "cmake-build-relwithdebinfo",
      "cmake-build-minsizerel",
    ],
  },
  {
    id: "risky-build",
    labelKey: "repoCleanRuleRiskyBuild",
    dirNames: ["build", "out", "vendor"],
    risky: true,
  },
  {
    id: "risky-ide",
    labelKey: "repoCleanRuleRiskyIde",
    dirNames: [".idea", ".vscode"],
    risky: true,
  },
]

/** 全部产物目录名（小写；供 scriptScan 等遍历跳过复用，遍历时同样按小写比较） */
export const ARTIFACT_DIR_NAMES: readonly string[] = [
  ...new Set(ARTIFACT_RULES.flatMap((rule) => rule.dirNames.map((name) => name.toLowerCase()))),
]

const RULES_BY_ID = new Map(ARTIFACT_RULES.map((rule) => [rule.id, rule]))

/** 路径里的目录段（不含最后的文件名），保留原始大小写 */
function directorySegments(path: string): string[] {
  const parts = path.split("/").filter(Boolean)
  return parts.slice(0, -1)
}

/**
 * 返回路径命中的全部规则（目录段按小写比较）。
 * 一个路径可能同时命中多个规则（如 bin/target/x），由调用方按 chip 维度分别计数。
 */
export function matchArtifactRules(path: string): ArtifactRule[] {
  const dirs = new Set(directorySegments(path).map((segment) => segment.toLowerCase()))
  if (dirs.size === 0) return []
  return ARTIFACT_RULES.filter((rule) =>
    rule.dirNames.some((name) => dirs.has(name.toLowerCase())),
  )
}

/**
 * 仓库实际用到的大小写：按小写目录名索引，值取路径里第一次出现的写法。
 * 只在 `paths` 里出现过的规范目录名才建映射，避免把整棵路径都驻留。
 */
function actualDirectoryCase(paths: readonly string[]): Map<string, string> {
  const known = new Set(ARTIFACT_DIR_NAMES)
  const actual = new Map<string, string>()
  for (const path of paths) {
    for (const segment of directorySegments(path)) {
      const lower = segment.toLowerCase()
      if (!known.has(lower) || actual.has(lower)) continue
      actual.set(lower, segment)
    }
  }
  return actual
}

/**
 * 把规则 id 合并成 BFG `--delete-folders` 的目录名列表（去重保序、上限截断）。
 *
 * - 只接受已知规则 id，未知 id 直接忽略，避免把外部输入拼进命令行；
 * - 目录名保留真实大小写：规则表里是规范写法，`paths` 里能找到仓库实际写法时优先用实际写法
 *   （例如仓库把 `Library` 写成 `library`，就按仓库的写法传，BFG 才匹配得上）；
 * - 去重按小写比较，避免同一目录以不同大小写重复进入 `{a,b}`。
 *
 * @param paths 当前可见的仓库路径（可选，用于校准大小写；不传则用规则里的规范名）
 */
export function artifactFolderGlobs(ruleIds: readonly string[], paths: readonly string[] = []): string[] {
  const actual = actualDirectoryCase(paths)
  const globs: string[] = []
  const seen = new Set<string>()
  for (const id of ruleIds) {
    const rule = RULES_BY_ID.get(id)
    if (!rule) continue
    for (const name of rule.dirNames) {
      const key = name.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      globs.push(actual.get(key) ?? name)
    }
  }
  return globs.slice(0, BFG_DELETE_GLOB_LIMIT)
}
