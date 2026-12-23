<!-- 敏感信息扫描与处置：扫描栏 / 摘要 / 列表 / 详情（宽侧栏、窄抽屉）/ 计划栏 -->
<template>
  <section
    ref="rootEl"
    class="grcp-secrets"
  >
    <SecretScanToolbar
      :i18n="i18n"
      :scope="scope"
      :scanning="scanning"
      :busy="busy"
      :result="result"
      :progress="progress"
      :auto-prune="autoPrune"
      :pruning="pruning"
      @run="runFromToolbar"
      @prune="emit('prune', scope)"
      @cancel="emit('cancel')"
      @update:scope="changeScope"
    />

    <div
      v-if="pruneError"
      class="grcp-error"
    >
      <Icon
        icon="mdi:alert-circle-outline"
        height="12"
      />
      <span>{{ pruneError }}</span>
    </div>

    <div
      v-if="error"
      class="grcp-error"
    >
      <Icon
        icon="mdi:alert-circle-outline"
        height="12"
      />
      <span>{{ error }}</span>
    </div>

    <div
      v-if="marksError"
      class="grcp-secrets-warning"
    >
      <Icon
        icon="mdi:alert-circle-outline"
        height="12"
      />
      <span>{{ marksError }}</span>
    </div>

    <template v-if="!scanning">
      <div
        v-if="staleAfterClean"
        class="grcp-secrets-note"
      >
        <Icon
          icon="mdi:history"
          height="12"
        />
        <span>{{ i18n.repoCleanSecretRescanAfterClean }}</span>
      </div>
      <div
        v-if="result && result.limitReached"
        class="grcp-secrets-warning grcp-secrets-warning--danger"
      >
        <Icon
          icon="mdi:alert-circle-outline"
          height="12"
        />
        <span>{{ fmtTemplate(i18n.repoCleanSecretLimit, result.findings.length) }}</span>
      </div>
      <div
        v-if="result && result.truncated"
        class="grcp-secrets-warning"
      >
        <Icon
          icon="mdi:alert-circle-outline"
          height="12"
        />
        <span>{{ fmtTemplate(i18n.repoCleanSecretTruncated, result.scannedCommits) }}</span>
      </div>
      <div
        v-if="result && (result.skippedLongLines ?? 0) > 0"
        class="grcp-secrets-warning"
      >
        <Icon
          icon="mdi:alert-circle-outline"
          height="12"
        />
        <span>{{ fmtTemplate(i18n.repoCleanSecretSkippedLong, result.skippedLongLines ?? 0) }}</span>
      </div>
      <div
        v-if="result && (result.skippedBinaryFiles ?? 0) > 0"
        class="grcp-secrets-warning"
      >
        <Icon
          icon="mdi:alert-circle-outline"
          height="12"
        />
        <span>{{ fmtTemplate(i18n.repoCleanSecretSkippedBinary, result.skippedBinaryFiles ?? 0) }}</span>
      </div>
      <div
        v-if="result && (result.skippedLargeFiles ?? 0) > 0"
        class="grcp-secrets-warning grcp-secrets-warning--danger"
      >
        <Icon
          icon="mdi:alert-circle-outline"
          height="12"
        />
        <span>{{ fmtTemplate(i18n.repoCleanSecretSkippedLarge, result.skippedLargeFiles ?? 0) }}</span>
      </div>
      <div
        v-if="staleScope"
        class="grcp-secrets-warning"
      >
        <Icon
          icon="mdi:alert-circle-outline"
          height="12"
        />
        <span>{{ i18n.repoCleanSecretScopeStale }}</span>
      </div>

      <div
        v-if="!result && !error"
        class="grcp-secrets-empty"
      >
        <Icon
          icon="mdi:shield-lock-outline"
          height="16"
        />
        <span>{{ i18n.repoCleanSecretNotRun }}</span>
      </div>
      <div
        v-else-if="result && result.empty"
        class="grcp-secrets-empty"
      >
        <Icon
          icon="mdi:source-commit"
          height="16"
        />
        <span>{{ i18n.repoCleanSecretEmptyRepo }}</span>
      </div>
      <div
        v-else-if="result && counts.total === 0"
        class="grcp-secrets-empty"
      >
        <Icon
          icon="mdi:check-circle-outline"
          height="16"
        />
        <span>{{ i18n.repoCleanSecretNone }}</span>
      </div>
      <template v-else-if="result">
        <div
          class="grcp-secret-summary"
          :aria-label="i18n.repoCleanSecretSummaryLabel"
        >
          <span class="grcp-secret-summary-chip">
            <span>{{ i18n.repoCleanSecretStatusPending }}</span>
            <strong>{{ counts.pending }}</strong>
          </span>
          <span
            v-if="counts.changed > 0"
            class="grcp-secret-summary-chip is-warning"
          >
            <span>{{ i18n.repoCleanSecretStatusChanged }}</span>
            <strong>{{ counts.changed }}</strong>
          </span>
          <span class="grcp-secret-summary-chip is-success">
            <span>{{ i18n.repoCleanSecretStatusCleaned }}</span>
            <strong>{{ counts.cleaned }}</strong>
          </span>
          <span class="grcp-secret-summary-chip">
            <span>{{ i18n.repoCleanSecretStatusFalsePositive }}</span>
            <strong>{{ counts.falsePositive }}</strong>
          </span>
          <span
            v-if="showMarked && counts.hidden > 0"
            class="grcp-secret-summary-note"
          >{{ fmtTemplate(i18n.repoCleanSecretShowingAll, counts.hidden) }}</span>
          <span
            v-else-if="!showMarked && counts.hidden > 0"
            class="grcp-secret-summary-note"
          >{{ fmtTemplate(i18n.repoCleanSecretHiddenByMarks, counts.hidden) }}</span>
        </div>

        <div
          v-if="!showMarked && counts.pending === 0 && counts.hidden > 0"
          class="grcp-secrets-empty"
        >
          <Icon
            icon="mdi:check-circle-outline"
            height="16"
          />
          <span>{{ fmtTemplate(i18n.repoCleanSecretAllMarked, counts.hidden) }}</span>
          <Button
            variant="ghost"
            size="xsmall"
            dense
            icon="magnify"
            :disabled="busy"
            @click="runFromToolbar('all', scope)"
          >{{ i18n.repoCleanSecretScanAll }}</Button>
        </div>
        <div
          v-else
          class="grcp-secret-workspace"
          :class="{ 'has-detail': !narrow && !!activeItem }"
        >
          <div class="grcp-secret-list-pane">
            <SecretFindingList
              :i18n="i18n"
              :items="view.items"
              :mode="showMarked ? 'all' : 'pending'"
              :selected="selected"
              :planned-ids="plannedIds"
              :active-id="activeId"
              @toggle-selected="toggleSelected"
              @set-selected="setSelected"
              @open="openDetail"
            />

            <div
              v-if="selectedItems.length > 0"
              class="grcp-secret-selection-bar"
            >
              <span class="grcp-secret-selection-count">
                {{ fmtTemplate(i18n.repoCleanSecretSelectedCount, selectedItems.length) }}
              </span>
              <Button
                v-if="addableSelected.length > 0"
                variant="ghost"
                size="xsmall"
                dense
                icon="databaseRemoveOutline"
                :disabled="actionsDisabled || staleScope"
                @click="addSelectedToPlan"
              >{{ fmtTemplate(i18n.repoCleanSecretAddSelected, addableSelected.length) }}</Button>
              <Button
                v-if="markableSelected.length > 0"
                variant="ghost"
                size="xsmall"
                dense
                icon="checkCircleOutline"
                :disabled="actionsDisabled || !marksUsable"
                :title="marksUsable ? i18n.repoCleanSecretMarkTip : i18n.repoCleanSecretMarkUnavailable"
                @click="markSelected('cleaned')"
              >{{ fmtTemplate(i18n.repoCleanSecretMarkSelectedCleaned, markableSelected.length) }}</Button>
              <Button
                v-if="markableSelected.length > 0"
                variant="ghost"
                size="xsmall"
                dense
                icon="eyeOff"
                :disabled="actionsDisabled || !marksUsable"
                :title="marksUsable ? i18n.repoCleanSecretMarkTip : i18n.repoCleanSecretMarkUnavailable"
                @click="markSelected('falsePositive')"
              >{{ fmtTemplate(i18n.repoCleanSecretMarkSelectedFalse, markableSelected.length) }}</Button>
              <Button
                variant="ghost"
                size="xsmall"
                dense
                @click="selected = new Set()"
              >{{ i18n.repoCleanSecretClearSelection }}</Button>
            </div>
          </div>

          <aside
            v-if="!narrow && activeItem"
            class="grcp-secret-detail-pane"
          >
            <SecretFindingDetail
              :i18n="i18n"
              :item="activeItem"
              :entry="entryOf(activeItem.finding.id)"
              :busy="actionsDisabled"
              :marks-usable="marksUsable"
              :mark-error="marksError"
              @close="activeId = null"
              @mark="onMarkOne"
              @unmark="emit('unmark', $event)"
              @set-plan="onSetPlan"
              @open-commit-diff="emit('openCommitDiff', $event)"
            />
          </aside>
        </div>

        <p
          v-if="result.scannedAt"
          class="grcp-secrets-last"
        >{{ fmtTemplate(i18n.repoCleanSecretLastScan, relativeTime(result.scannedAt, i18n)) }} · {{ fmtTemplate(i18n.repoCleanSecretTook, formatDuration(result.durationMs)) }}</p>
        <p class="grcp-secrets-privacy">{{ i18n.repoCleanSecretPrivacy }}</p>
      </template>
    </template>

    <SecretCleanupPlanBar
      v-if="planItems.length > 0"
      :i18n="i18n"
      :count="planItems.length"
      :replace-count="planReplaceCount"
      :delete-count="planDeleteCount"
      :invalid-count="planInvalidCount"
      :busy="busy || staleAfterClean"
      @clear="emit('clearPlan')"
      @run="emit('runPlan')"
    />

    <!-- 详情抽屉 Teleport 到 body：脱离面板 overflow 与层叠上下文，不被其他 body 浮层盖住 -->
    <Teleport to="body">
      <Drawer
        v-if="narrow"
        :visible="!!activeItem"
        position="right"
        size="medium"
        :show-header="false"
        :close-label="i18n.repoCleanSecretCloseDetail"
        :aria-label="i18n.repoCleanSecretDetailTitle"
        @update:visible="onDrawerVisible"
      >
        <div
          v-if="activeItem"
          class="grcp-secret-drawer-body"
        >
          <SecretFindingDetail
            :i18n="i18n"
            :item="activeItem"
            :entry="entryOf(activeItem.finding.id)"
            :busy="actionsDisabled"
            :marks-usable="marksUsable"
            :mark-error="marksError"
            @close="activeId = null"
            @mark="onMarkOne"
            @unmark="emit('unmark', $event)"
            @set-plan="onSetPlan"
            @open-commit-diff="emit('openCommitDiff', $event)"
          />
        </div>
      </Drawer>
    </Teleport>
  </section>
</template>

<script setup lang="ts">
// 敏感信息扫描与处置的编排：扫描模式/范围、勾选、详情打开、批量动作与过期结果禁用。
// 判断与生成规则都在 utils；这里只把已算好的 view/plan 投影到组件。
import type {
  SecretCleanDraft,
  SecretCleanPlanItem,
} from "../../utils/secretCleanPlan"
import type { SecretFindingView } from "../../utils/secretResolution"
import type {
  SecretFinding,
  SecretResolution,
  SecretResolutionKind,
  SecretScanProgress,
  SecretScanResult,
  SecretScanScope,
  SecretScanViewMode,
} from "../../types"
import { Icon } from "@iconify/vue"
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue"
import { formatDuration } from "../../utils/pipelineGraph"
import { relativeTime } from "../../utils/format"
import { fmtTemplate } from "../../utils/i18nFormat"
import { canDraftSecretCleanup } from "../../utils/secretCleanPlan"
import { buildSecretScanView } from "../../utils/secretResolution"
import Button from "@/components/Button.vue"
import Drawer from "@/components/Drawer.vue"
import SecretCleanupPlanBar from "./SecretCleanupPlanBar.vue"
import SecretFindingDetail from "./SecretFindingDetail.vue"
import SecretFindingList from "./SecretFindingList.vue"
import SecretScanToolbar from "./SecretScanToolbar.vue"

const props = defineProps<{
  i18n: Record<string, any>
  /** 项目身份：换项目时清掉本组件的查看状态（勾选/打开/过滤） */
  projectId: string
  result: SecretScanResult | null
  /** 外部发起扫描（如从排行下钻）时的默认展示口径；手动扫描按钮会显式覆盖 */
  preferredMode?: SecretScanViewMode
  /** 当前本地仓库的标记表（只读） */
  marks: Readonly<Record<string, SecretResolution>>
  marksUsable: boolean
  marksError: string
  scanning: boolean
  progress: SecretScanProgress
  error: string
  busy: boolean
  staleAfterClean: boolean
  autoPrune: boolean
  pruning: boolean
  pruneError: string
  planItems: SecretCleanPlanItem[]
  planReplaceCount: number
  planDeleteCount: number
  planInvalidCount: number
}>()

const emit = defineEmits<{
  run: [scope: SecretScanScope, mode: SecretScanViewMode]
  cancel: []
  prune: [scope: SecretScanScope]
  mark: [finding: SecretFinding, kind: SecretResolutionKind]
  markMany: [findings: SecretFinding[], kind: SecretResolutionKind]
  unmark: [finding: SecretFinding]
  setPlan: [finding: SecretFinding, draft: SecretCleanDraft | null]
  addPlan: [findings: SecretFinding[]]
  clearPlan: []
  runPlan: []
  openCommitDiff: [finding: SecretFinding]
}>()

const scope = ref<SecretScanScope>("all")
const showMarked = ref(false)
const selected = ref<Set<string>>(new Set())
const activeId = ref<string | null>(null)
let requestedMode: SecretScanViewMode | null = null

const view = computed(() => buildSecretScanView(props.result?.findings ?? [], props.marks, showMarked.value ? "all" : "pending"))
const counts = computed(() => view.value.counts)
const activeItem = computed<SecretFindingView | null>(() =>
  view.value.allItems.find((item) => item.finding.id === activeId.value) ?? null,
)
const plannedIds = computed(() => new Set(props.planItems.map((item) => item.findingId)))
const plannedById = computed(() => {
  const map = new Map<string, SecretCleanPlanItem>()
  for (const item of props.planItems) map.set(item.findingId, item)
  return map
})

function entryOf(id: string): SecretCleanPlanItem | undefined {
  return plannedById.value.get(id)
}

const selectedItems = computed(() => view.value.items.filter((item) => selected.value.has(item.finding.id)))
const addableSelected = computed(() => selectedItems.value
  .map((item) => item.finding)
  .filter((finding) => canDraftSecretCleanup(finding)))
const markableSelected = computed(() => selectedItems.value.filter((item) =>
  item.status === "pending" || item.status === "changed",
).map((item) => item.finding))

const staleScope = computed(() => !!props.result && props.result.scope !== scope.value)
const actionsDisabled = computed(() => props.busy || props.staleAfterClean)

function runFromToolbar(mode: SecretScanViewMode, nextScope: SecretScanScope): void {
  if (props.busy || props.scanning) return
  requestedMode = mode
  emit("run", nextScope, mode)
}

function changeScope(next: SecretScanScope): void {
  if (next === scope.value) return
  scope.value = next
  // 清理草稿属于上一范围的结果，换范围后不得带到向导。
  emit("clearPlan")
  selected.value = new Set()
}

watch(() => props.result?.scannedAt ?? "", () => {
  const mode = requestedMode ?? props.preferredMode ?? "pending"
  requestedMode = null
  showMarked.value = mode === "all"
  selected.value = new Set()
  activeId.value = null
})

watch(() => props.projectId, () => {
  scope.value = "all"
  showMarked.value = false
  requestedMode = null
  selected.value = new Set()
  activeId.value = null
})

// 标记/模式变化后，详情不能继续展示已经被折叠的条目。
watch(() => view.value.items.map((item) => item.finding.id).join("\n"), () => {
  if (activeId.value && !activeItem.value) activeId.value = null
  const visible = new Set(view.value.items.map((item) => item.finding.id))
  const next = new Set([...selected.value].filter((id) => visible.has(id)))
  if (next.size !== selected.value.size) selected.value = next
})

function toggleSelected(id: string): void {
  const next = new Set(selected.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  selected.value = next
}

function setSelected(ids: string[]): void {
  selected.value = new Set(ids)
}

function openDetail(id: string): void {
  activeId.value = activeId.value === id ? null : id
}

function addSelectedToPlan(): void {
  if (actionsDisabled.value || staleScope.value) return
  emit("addPlan", addableSelected.value)
}

function markSelected(kind: SecretResolutionKind): void {
  if (actionsDisabled.value || !props.marksUsable) return
  const findings = markableSelected.value
  if (findings.length === 0) return
  selected.value = new Set()
  emit("markMany", findings, kind)
}

function onMarkOne(finding: SecretFinding, kind: SecretResolutionKind): void {
  if (actionsDisabled.value || !props.marksUsable) return
  emit("mark", finding, kind)
}

function onSetPlan(finding: SecretFinding, draft: SecretCleanDraft | null): void {
  emit("setPlan", finding, draft)
}

function onDrawerVisible(visible: boolean): void {
  if (!visible) activeId.value = null
}

const narrow = ref(false)
const rootEl = ref<HTMLElement | null>(null)
let media: MediaQueryList | null = null
let resizeObserver: ResizeObserver | null = null
function syncNarrow(): void {
  narrow.value = media?.matches ?? false
}
onMounted(() => {
  // 思源 Dock 常只有 300~400px：用宿主自己的窄屏断点，桌面端最小窗口的 1119px 不能照搬。
  media = window.matchMedia("(max-width: 899px)")
  syncNarrow()
  media.addEventListener("change", syncNarrow)
  // 部分 Electron 版本只改 innerWidth 而不派发 MediaQueryList 的 change；窗口 resize 兜底。
  window.addEventListener("resize", syncNarrow)
  // 再观察根元素尺寸：窗口拖拽/系统缩放时即使没有 window resize 事件，布局变化也能感知。
  if (typeof ResizeObserver !== "undefined" && rootEl.value) {
    resizeObserver = new ResizeObserver(syncNarrow)
    resizeObserver.observe(rootEl.value)
  }
})
onBeforeUnmount(() => {
  media?.removeEventListener("change", syncNarrow)
  window.removeEventListener("resize", syncNarrow)
  resizeObserver?.disconnect()
})
</script>

<style lang="scss">
@use "../../styles/SensitiveScanSection.scss";
</style>
