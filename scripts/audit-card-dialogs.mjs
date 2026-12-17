#!/usr/bin/env node
/**
 * 卡内弹窗结构审计（硬性约定 11）。
 *
 * 规则不是靠记忆执行：所有 features/gitPush/components 下的 <Dialog> 必须
 *   1. 位于 <Teleport to="body"> 内；
 *   2. 显式 :closable="false"；
 *   3. 提供自定义 <template #header>；
 *   4. 自定义 header 内有 icon="close" 的关闭按钮。
 *
 * 存量 9 个例外已全部迁移，门禁不接受任何白名单豁免；漏一条结构规则就直接失败。
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { dirname, join, relative, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { parse } from "vue/compiler-sfc"

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const FEATURE_ROOT = [
  join(REPO_ROOT, "src/renderer/src/features/gitPush"),
  join(REPO_ROOT, "src/features/gitPush"),
].find((dir) => existsSync(join(dir, "components")))

if (!FEATURE_ROOT) {
  console.error("[audit:dialogs] 找不到 features/gitPush/components（桌面端 / 插件端路径均不存在）")
  process.exit(2)
}

const COMPONENTS_ROOT = join(FEATURE_ROOT, "components")

const RULE_DESCRIPTIONS = {
  teleport: "必须在 <Teleport to=\"body\"> 内",
  closable: "Dialog 必须显式 :closable=\"false\"",
  header: "必须提供自定义 <template #header>",
  close: "自定义 header 内必须有 icon=\"close\" 的关闭按钮",
}

function walkFiles(dir) {
  const out = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...walkFiles(full))
    else if (entry.isFile() && entry.name.endsWith(".vue")) out.push(full)
  }
  return out
}

function staticAttr(node, name) {
  return node.props?.find((prop) => prop.type === 6 && prop.name === name) ?? null
}

function boundProp(node, name) {
  return node.props?.find((prop) => prop.type === 7 && prop.name === "bind"
    && prop.arg?.type === 4 && prop.arg.content === name) ?? null
}

function staticAttrValue(node, name) {
  const attr = staticAttr(node, name)
  return attr?.value?.type === 2 ? attr.value.content.trim() : ""
}

function isBodyTeleport(node) {
  if (node.tag !== "Teleport") return false
  const staticTo = staticAttrValue(node, "to")
  if (staticTo === "body") return true
  const bound = boundProp(node, "to")
  return !!bound?.exp && /^["']body["']$/.test(bound.exp.content.trim())
}

function hasHeaderSlot(node) {
  return (node.children ?? []).some((child) => child.type === 1 && child.tag === "template"
    && (child.props ?? []).some((prop) =>
      prop.type === 7 && prop.name === "slot" && prop.arg?.type === 4 && prop.arg.content === "header"))
}

function headerSlotNode(node) {
  return (node.children ?? []).find((child) => child.type === 1 && child.tag === "template"
    && (child.props ?? []).some((prop) =>
      prop.type === 7 && prop.name === "slot" && prop.arg?.type === 4 && prop.arg.content === "header")) ?? null
}

function containsCloseButton(node) {
  if (!node) return false
  if (node.type === 1 && node.tag === "Button") {
    const icon = staticAttrValue(node, "icon")
    if (icon === "close") return true
    const bound = boundProp(node, "icon")
    if (bound?.exp && /^["']close["']$/.test(bound.exp.content.trim())) return true
  }
  if ((node.children ?? []).some(containsCloseButton)) return true
  return (node.branches ?? []).some((branch) => (branch.children ?? []).some(containsCloseButton))
}

function collectDialogViolations(root) {
  const violations = []

  function walk(node, teleported) {
    if (!node || typeof node !== "object") return
    const isElement = node.type === 1
    if (isElement && node.tag === "Dialog") {
      const missing = []
      if (!teleported) missing.push("teleport")
      if (boundProp(node, "closable")?.exp?.content.trim() !== "false") missing.push("closable")
      if (!hasHeaderSlot(node)) {
        missing.push("header")
        missing.push("close")
      } else if (!containsCloseButton(headerSlotNode(node))) {
        missing.push("close")
      }
      if (missing.length) {
        violations.push({
          line: node.loc.start.line,
          rules: missing,
        })
      }
    }
    const nextTeleported = teleported || (isElement && isBodyTeleport(node))
    for (const child of node.children ?? []) walk(child, nextTeleported)
    for (const branch of node.branches ?? []) {
      for (const child of branch.children ?? []) walk(child, nextTeleported)
    }
  }

  walk(root, false)
  return violations
}

function formatMissing(rules) {
  return rules.map((rule) => RULE_DESCRIPTIONS[rule] ?? rule).join("；")
}

function main() {
  const files = walkFiles(COMPONENTS_ROOT)
    .filter((file) => statSync(file).isFile())
    .sort()
  const errors = []

  for (const file of files) {
    const source = readFileSync(file, "utf8")
    const descriptor = parse(source, { filename: file }).descriptor
    if (!descriptor.template?.ast) continue
    const violations = collectDialogViolations(descriptor.template.ast)
    if (!violations.length) continue

    for (const violation of violations) {
      errors.push(`${relative(REPO_ROOT, file)}:${violation.line}  ${formatMissing(violation.rules)}`)
    }
  }

  if (errors.length) {
    console.error("❌ 卡内弹窗结构审计失败：")
    for (const error of errors) console.error(`  ${error}`)
    console.error("\n修复方式见 AGENTS.md 硬性约定 11：Teleport to body + :closable=\"false\" + 自定义 #header（含关闭按钮）。")
    process.exitCode = 1
    return
  }

  console.log("✅ 卡内弹窗结构审计通过")
}

main()
