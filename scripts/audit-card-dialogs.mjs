#!/usr/bin/env node
/**
 * 子窗体结构审计（硬性约定 11）+ 浮层 Teleport 覆盖审计。
 *
 * 规则不是靠记忆执行：全部 features 下的
 *   1. <Dialog> / <Drawer> 必须位于 <Teleport to="body"> 内；
 *   2. 标题栏布局与关闭按钮由共享弹层拥有：普通 <template #header> 内不得自绘
 *      带 close 图标的关闭按钮；额外操作放 #header-actions，禁用关闭用 :close-disabled；
 *   3. <ConfirmDialog> 必须位于 <Teleport to="body"> 内；
 *   4. 自定义遮罩弹窗（模板里含 gp-mask / gca-mask / gpr-fm-overlay / gp-cmd-overlay 类）：
 *      遮罩要么在本文件内被 Teleport 包住，要么所有使用该组件的地方都在 Teleport 内。
 * 扫描范围是 features 整个目录（含 index.vue 与组件），避免只守住一个功能、其他功能继续漂移。
 *
 * 存量例外：无。漏一条结构规则就直接失败。
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { basename, dirname, join, relative, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { parse } from "vue/compiler-sfc"

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const FEATURE_ROOT = join(REPO_ROOT, "src/features")

if (!FEATURE_ROOT) {
  console.error("[audit:dialogs] 找不到 src/features")
  process.exit(2)
}

const RULE_DESCRIPTIONS = {
  teleport: "必须在 <Teleport to=\"body\"> 内",
  headerClose: "不得在 #header 内自绘关闭按钮：由 Dialog / Drawer 内置关闭承担，禁用用 :close-disabled",
  headerContent: "自定义 #header 左侧必须使用共享 DialogHeading（多页签标题栏须使用 role=\"tablist\"）",
  closebutton: "关闭按钮归共享弹层所有：禁用用 :close-disabled，不要覆写 #closebutton",
}

/**
 * 仍保留手写 `role="dialog"` / 自绘标题类的合法例外：
 * - pageLock 由统一入口 createModalVueApp 提供遮罩外壳，内部标题已用 DialogHeading；
 * - 其余两者是非模态内联编辑浮层，不是子窗体。
 */
const LEGACY_SHELL_ALLOWLIST = new Map([
  ["src/features/pageLock/components/LockDialog.vue", "createModalVueApp 宿主壳，内部标题已复用共享组件"],
  ["src/features/docNavigation/components/FilterKeywordsEditor.vue", "非模态内联筛选浮层"],
  ["src/features/gitPush/components/CommitAnalysis/CommitAnalysisSettings.vue", "非模态内联设置浮层"],
])

/** 共享遮罩基座的类名：带这些类的元素就是全屏遮罩根 */
const MASK_CLASSES = new Set(["gp-mask", "gca-mask", "gpr-fm-overlay", "gp-cmd-overlay"])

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

function hasCloseButtonSlot(node) {
  return (node.children ?? []).some((child) => child.type === 1 && child.tag === "template"
    && (child.props ?? []).some((prop) =>
      prop.type === 7 && prop.name === "slot" && prop.arg?.type === 4 && prop.arg.content === "closebutton"))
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

function containsTag(node, tag) {
  if (!node) return false
  if (node.type === 1 && node.tag === tag) return true
  return (node.children ?? []).some((child) => containsTag(child, tag))
    || (node.branches ?? []).some((branch) => (branch.children ?? []).some((child) => containsTag(child, tag)))
}

function containsTablist(node) {
  if (!node) return false
  if (node.type === 1 && node.props?.some((prop) =>
    prop.type === 6 && prop.name === "role" && prop.value?.content?.trim() === "tablist")) {
    return true
  }
  return (node.children ?? []).some((child) => containsTablist(child))
    || (node.branches ?? []).some((branch) => (branch.children ?? []).some((child) => containsTablist(child)))
}

function elementClasses(node) {
  const attr = staticAttr(node, "class")
  if (attr?.value?.type !== 2) return []
  return attr.value.content.trim().split(/\s+/).filter(Boolean)
}

/** 找出没有共享弹层壳、却仍以 role="dialog" 标记的模板元素（防止新自绘壳绕过审计） */
function findRoleDialogLines(root) {
  const lines = []
  function walk(node) {
    if (!node || typeof node !== "object") return
    if (node.type === 1 && node.props?.some((prop) =>
      prop.type === 6 && prop.name === "role"
      && prop.value?.content?.trim() === "dialog")) {
      lines.push(node.loc.start.line)
    }
    for (const child of node.children ?? []) walk(child)
    for (const branch of node.branches ?? []) {
      for (const child of branch.children ?? []) walk(child)
    }
  }
  walk(root)
  return lines
}

function isMaskElement(node) {
  if (node.type !== 1) return false
  return elementClasses(node).some((cls) => MASK_CLASSES.has(cls))
}

/**
 * 收集 Dialog 结构违规，以及文件内遮罩元素是否被本文件的 Teleport 包住。
 * 返回值里的 maskElements 用于判断该组件是否需要在「使用点」补 Teleport。
 */
function collectViolations(root) {
  const violations = []
  const maskElements = []

  function walk(node, teleported) {
    if (!node || typeof node !== "object") return
    const isElement = node.type === 1
    if (isElement && (node.tag === "Dialog" || node.tag === "Drawer")) {
      const missing = []
      if (!teleported) missing.push("teleport")
      if (hasHeaderSlot(node)) {
        const header = headerSlotNode(node)
        if (containsCloseButton(header)) missing.push("headerClose")
        if (!containsTag(header, "DialogHeading") && !containsTablist(header)) {
          missing.push("headerContent")
        }
      }
      if (hasCloseButtonSlot(node)) missing.push("closebutton")
      if (missing.length) {
        violations.push({
          line: node.loc.start.line,
          rules: missing,
        })
      }
    } else if (isElement && node.tag === "ConfirmDialog") {
      if (!teleported) {
        violations.push({
          line: node.loc.start.line,
          rules: ["teleport"],
        })
      }
    }
    if (isElement && isMaskElement(node)) {
      maskElements.push({ line: node.loc.start.line, teleported })
    }
    const nextTeleported = teleported || (isElement && isBodyTeleport(node))
    for (const child of node.children ?? []) walk(child, nextTeleported)
    for (const branch of node.branches ?? []) {
      for (const child of branch.children ?? []) walk(child, nextTeleported)
    }
  }

  walk(root, false)
  return { violations, maskElements }
}

/** 遍历模板里的组件使用点（用于检查「遮罩组件」的使用处是否 Teleport） */
function walkUsages(root, visit) {
  function walk(node, teleported) {
    if (!node || typeof node !== "object") return
    const isElement = node.type === 1
    if (isElement) visit(node, teleported)
    const nextTeleported = teleported || (isElement && isBodyTeleport(node))
    for (const child of node.children ?? []) walk(child, nextTeleported)
    for (const branch of node.branches ?? []) {
      for (const child of branch.children ?? []) walk(child, nextTeleported)
    }
  }
  walk(root, false)
}

function formatMissing(rules) {
  return rules.map((rule) => RULE_DESCRIPTIONS[rule] ?? rule).join("；")
}

function main() {
  const files = walkFiles(FEATURE_ROOT)
    .filter((file) => statSync(file).isFile())
    .sort()
  const errors = []
  const parsedFiles = []

  for (const file of files) {
    const source = readFileSync(file, "utf8")
    const descriptor = parse(source, { filename: file }).descriptor
    if (!descriptor.template?.ast) continue
    parsedFiles.push({
      file,
      descriptor,
      source,
      result: collectViolations(descriptor.template.ast),
    })
  }

  // 自定义遮罩弹窗：遮罩没在本文件 Teleport 包住 → 记下组件名，要求所有使用点都在 Teleport 内
  const maskComponentNames = new Map()
  for (const { file, result } of parsedFiles) {
    if (!result.maskElements.some((element) => !element.teleported)) continue
    const name = basename(file, ".vue")
    if (name === "index" || name === "App") continue
    maskComponentNames.set(name, file)
  }

  for (const { file, descriptor, result } of parsedFiles) {
    for (const violation of result.violations) {
      errors.push(`${relative(REPO_ROOT, file)}:${violation.line}  ${formatMissing(violation.rules)}`)
    }
    if (!maskComponentNames.size) continue
    walkUsages(descriptor.template.ast, (node, teleported) => {
      if (!maskComponentNames.has(node.tag) || teleported) return
      errors.push(`${relative(REPO_ROOT, file)}:${node.loc.start.line}  <${node.tag}> 未位于 <Teleport to="body"> 内（该组件是遮罩弹窗）`)
    })
  }

  // 旧自绘壳兜底：模态必须走共享组件，不能靠新的自绘标题栏绕过上面的 Dialog 审计。
  for (const { file, descriptor, source } of parsedFiles) {
    const relativePath = relative(REPO_ROOT, file).replaceAll("\\", "/")
    if (LEGACY_SHELL_ALLOWLIST.has(relativePath)) continue
    if (/\b(?:dialog-header|dialog__header|modal-header)\b/.test(source)) {
      errors.push(`${relativePath}  不得再自绘模态标题栏（dialog-header 等）；请改用共享 Dialog / Drawer + DialogHeading。`)
    }
    const roleDialogLines = findRoleDialogLines(descriptor.template.ast)
    if (roleDialogLines.length) {
      errors.push(`${relativePath}:${roleDialogLines[0]}  带 role="dialog" 的模态壳必须使用共享 Dialog / Drawer；非模态浮层请登记例外。`)
    }
  }

  if (errors.length) {
    console.error("❌ 子窗体结构审计失败：")
    for (const error of errors) console.error(`  ${error}`)
    console.error("\n修复方式见 AGENTS.md 硬性约定 11：Teleport to body；标题栏只留左侧内容，关闭按钮由共享弹层渲染，额外操作走 #header-actions。")
    process.exitCode = 1
    return
  }

  console.log("✅ 子窗体结构审计通过")
}

main()
