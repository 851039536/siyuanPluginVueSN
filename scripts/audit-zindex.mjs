#!/usr/bin/env node
/**
 * 全局 z-index 审计（插件侧，本次同步范围）：≥1000 的层级字面量必须改走
 * src/components/kit/variables.scss 的 $z-* Token。
 *
 * 扫描范围只含本次已迁移的两处：components/styles 与 features/gitPush。
 * 其余 feature（floatingToolbar / passwordVault / htmlViewer / video 等）及
 * components/kit/mixins.scss 的 si-overlay 默认 10000 是插件独有的历史层级，
 * 需单独方案与逐次同意后再迁，不在本审计覆盖范围内。
 *
 * 只读、不修改任何文件。
 */
import { readdirSync, readFileSync } from "node:fs"
import { dirname, extname, join, relative, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const SCOPES = [
  join(REPO_ROOT, "src/components/styles"),
  join(REPO_ROOT, "src/features/gitPush"),
]
const GLOBAL_THRESHOLD = 1000

function walkFiles(dir) {
  const out = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...walkFiles(full))
    else if (entry.isFile() && [".scss", ".vue", ".ts"].includes(extname(entry.name))) out.push(full)
  }
  return out
}

/** 去掉注释，避免把说明文字里的“z-index: 10000”当成代码 */
function stripComments(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, (match) => match.replace(/[^\n]/g, " "))
    .replace(/(^|[^:])\/\/[^\n]*/g, (match, prefix) => prefix + " ".repeat(match.length - prefix.length))
}

function main() {
  const errors = []
  const patterns = [
    /z-index\s*:\s*(-?\d+)/g,
    /zIndex\s*:\s*["']?(-?\d+)/g,
  ]

  for (const file of SCOPES.flatMap(walkFiles).sort()) {
    const source = stripComments(readFileSync(file, "utf8"))
    const lines = source.split(/\r?\n/)
    for (let i = 0; i < lines.length; i++) {
      for (const pattern of patterns) {
        pattern.lastIndex = 0
        let match
        while ((match = pattern.exec(lines[i])) !== null) {
          const value = Number(match[1])
          if (Math.abs(value) < GLOBAL_THRESHOLD) continue
          errors.push(`${relative(REPO_ROOT, file)}:${i + 1}  ${match[0].trim()}（≥${GLOBAL_THRESHOLD}，请改用 kit/variables.scss 的 $z-* Token）`)
        }
      }
    }
  }

  if (errors.length) {
    console.error("❌ 全局 z-index 审计失败（插件侧本次同步范围）：")
    for (const error of errors) console.error(`  ${error}`)
    console.error("\n层级 Token 真源：src/components/kit/variables.scss；范围：components/styles + features/gitPush。")
    process.exitCode = 1
    return
  }

  console.log("✅ 全局 z-index 审计通过（插件侧 components/styles + features/gitPush）")
}

main()
