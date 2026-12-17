// 敏感信息清理草稿状态（仅当前结果的内存草稿）：加入、修改替换值、移出与生成 BFG 计划。
import type { Ref } from "vue"
import type { SecretFinding, SecretScanResult } from "../types"
import { computed, ref, watch } from "vue"
import type { SecretCleanDraft, SecretCleanPlanItem } from "../utils/secretCleanPlan"
import { buildSecretCleanupPlan, canDraftSecretCleanup, defaultSecretCleanDraft } from "../utils/secretCleanPlan"

export function useSecretCleanPlan(result: Ref<SecretScanResult | null>) {
  const drafts = ref<Record<string, SecretCleanDraft>>({})

  function clear(): void {
    drafts.value = {}
  }

  /** 换项目、换范围、重扫或清理后，旧结果下的草稿一律不算数 */
  watch(
    () => result.value?.scannedAt ?? "",
    (next, previous) => {
      if (next !== previous) drafts.value = {}
    },
  )

  /** 以默认处置加入；已有草稿不覆盖（避免批量加入把用户的自定义值重置） */
  function add(findings: readonly SecretFinding[], overrides?: Readonly<Record<string, SecretCleanDraft>>): void {
    const next = { ...drafts.value }
    let changed = false
    for (const finding of findings) {
      if (next[finding.id] || !canDraftSecretCleanup(finding)) continue
      const draft = overrides?.[finding.id] ?? defaultSecretCleanDraft(finding)
      if (!draft) continue
      next[finding.id] = draft
      changed = true
    }
    if (changed) drafts.value = next
  }

  /**
   * 更新/加入单条草稿；传 null 表示不自动处理（移出计划）。
   * 外部只有一个入口，所以“改为手动”与“移出”不会留下两种状态。
   */
  function set(finding: SecretFinding, draft: SecretCleanDraft | null): void {
    const next = { ...drafts.value }
    if (!draft || !canDraftSecretCleanup(finding)) {
      if (!(finding.id in next)) return
      delete next[finding.id]
      drafts.value = next
      return
    }
    if (finding.action === "replace" && draft.mode !== "replace") return
    if (finding.action === "deleteFile" && draft.mode !== "deleteFile") return
    next[finding.id] = draft.mode === "replace"
      ? { mode: "replace", replacement: draft.replacement }
      : { mode: "deleteFile", replacement: "" }
    drafts.value = next
  }

  function remove(id: string): void {
    if (!(id in drafts.value)) return
    const next = { ...drafts.value }
    delete next[id]
    drafts.value = next
  }

  function removeMany(ids: readonly string[]): void {
    const next = { ...drafts.value }
    let changed = false
    for (const id of ids) {
      if (id in next) {
        delete next[id]
        changed = true
      }
    }
    if (changed) drafts.value = next
  }

  /** 只编译当前仍存在的命中；旧草稿残留不会变成对不存在项的规则 */
  const build = computed(() => buildSecretCleanupPlan(result.value?.findings ?? [], drafts.value))
  const items = computed(() => build.value.items)
  const byFinding = computed(() => {
    const map = new Map<string, SecretCleanPlanItem>()
    for (const item of items.value) map.set(item.findingId, item)
    return map
  })
  const ids = computed(() => new Set(items.value.map((item) => item.findingId)))
  const count = computed(() => items.value.length)
  const invalidCount = computed(() => build.value.invalidCount)
  const replaceCount = computed(() => items.value.filter((item) => item.mode === "replace" && !item.error).length)
  const deleteCount = computed(() => items.value.filter((item) => item.mode === "deleteFile").length)

  return {
    drafts,
    build,
    items,
    byFinding,
    ids,
    count,
    invalidCount,
    replaceCount,
    deleteCount,
    add,
    set,
    remove,
    removeMany,
    clear,
  }
}
