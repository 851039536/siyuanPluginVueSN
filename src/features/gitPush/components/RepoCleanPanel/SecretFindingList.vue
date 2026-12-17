<!-- 敏感信息命中列表：轻量筛选 + 可选择的精简行；操作都在右侧详情，不塞进行内 -->
<template>
  <div class="grcp-secret-list-wrap">
    <div
      v-if="mode === 'all'"
      class="grcp-secret-status-tabs"
      role="group"
      :aria-label="i18n.repoCleanSecretStatusFilterLabel"
    >
      <span class="grcp-secret-filter-label">{{ i18n.repoCleanSecretStatusFilterShort }}</span>
      <button
        v-for="tab in statusTabs"
        :key="tab.value"
        type="button"
        class="grcp-secret-filter"
        :class="{ 'is-active': statusFilter === tab.value }"
        :aria-pressed="statusFilter === tab.value"
        @click="statusFilter = tab.value"
      >
        <span>{{ tab.label }}</span>
        <span class="grcp-secret-filter-count">{{ tab.count }}</span>
      </button>
    </div>

    <div
      class="grcp-secret-filters"
      role="group"
      :aria-label="i18n.repoCleanSecretFilterLabel"
    >
      <span class="grcp-secret-filter-label">{{ i18n.repoCleanSecretSeverityFilterShort }}</span>
      <button
        v-for="tab in severityTabs"
        :key="tab.value"
        type="button"
        class="grcp-secret-filter"
        :class="{ 'is-active': severityFilter === tab.value }"
        :aria-pressed="severityFilter === tab.value"
        :title="tab.value === 'all' ? '' : severityText(tab.value)"
        @click="severityFilter = tab.value"
      >
        <span>{{ tab.label }}</span>
        <span class="grcp-secret-filter-count">{{ tab.count }}</span>
      </button>
      <HelpPopover
        :i18n="i18n"
        :title="i18n.repoCleanSecretSeverityTitle"
        :items="severityHelpItems"
        placement="down"
      />
    </div>

    <div
      v-if="filtered.length === 0"
      class="grcp-secrets-empty"
    >
      <Icon
        icon="mdi:filter-variant"
        height="16"
      />
      <span>{{ i18n.repoCleanSecretFilterEmpty }}</span>
    </div>
    <template v-else>
      <div class="grcp-secret-select-row">
        <Checkbox
          binary
          size="xsmall"
          :model-value="selectedAllFiltered"
          :indeterminate="selectedFilteredCount > 0 && !selectedAllFiltered"
          :label="fmtTemplate(i18n.repoCleanSecretSelectVisible, filtered.length)"
          @update:model-value="toggleSelectAll"
        />
        <span
          v-if="selectedFilteredCount > 0"
          class="grcp-secret-select-hint"
        >{{ fmtTemplate(i18n.repoCleanSecretSelectedCount, selectedFilteredCount) }}</span>
      </div>

      <div class="grcp-secret-list">
        <div
          v-for="item in filtered"
          :key="item.finding.id"
          class="grcp-secret-item"
          :class="{ 'is-active': activeId === item.finding.id }"
        >
          <span
            class="grcp-secret-check"
            @click.stop
          >
            <Checkbox
              binary
              size="xsmall"
              :model-value="selected.has(item.finding.id)"
              :aria-label="i18n.repoCleanSecretSelectRow"
              @update:model-value="emit('toggleSelected', item.finding.id)"
            />
          </span>
          <button
            type="button"
            class="grcp-secret-open"
            :aria-expanded="activeId === item.finding.id"
            @click="emit('open', item.finding.id)"
          >
            <span class="grcp-secret-main">
              <Tag
                :variant="severityVariant(item.finding.severity)"
                size="xsmall"
                :title="severityText(item.finding.severity)"
              >{{ severityLabel(item.finding.severity) }}</Tag>
              <span class="grcp-secret-rule">{{ ruleLabel(item.finding) }}</span>
              <code
                class="grcp-secret-value"
                :title="i18n.repoCleanSecretPrivacy"
              >{{ item.finding.masked }}</code>
              <span class="grcp-secret-count">{{ occurrencesText(item.finding) }}</span>
              <Tag
                v-if="plannedIds.has(item.finding.id)"
                variant="primary"
                size="xsmall"
              >{{ i18n.repoCleanSecretPlanned }}</Tag>
              <Tag
                :variant="statusVariant(item.status)"
                size="xsmall"
              >{{ statusText(item.status) }}</Tag>
              <span
                v-if="item.finding.inHead"
                class="grcp-secret-head-flag"
                :title="i18n.repoCleanSecretInHeadTip"
              >{{ i18n.repoCleanSecretInHead }}</span>
            </span>
            <span class="grcp-secret-meta">
              <span
                class="grcp-secret-path"
                :title="pathText(item.finding)"
              >{{ pathText(item.finding) }}</span>
              <span class="grcp-secret-commit">{{ shortCommit(item.finding.commit) }}</span>
              <span
                class="grcp-secret-time"
                :title="formatDateTime(item.finding.committedAt)"
              >{{ formatDate(item.finding.committedAt) }}</span>
            </span>
          </button>
          <Icon
            class="grcp-secret-chevron"
            :icon="activeId === item.finding.id ? 'mdi:chevron-up' : 'mdi:chevron-right'"
            height="14"
          />
        </div>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
// 敏感信息命中列表（只做筛选、选择与打开；处置在详情与底部计划栏）
import type { SecretFinding, SecretScanViewMode, SecretSeverity } from "../../types"
import type { SecretFindingStatus, SecretFindingView } from "../../utils/secretResolution"
import { Icon } from "@iconify/vue"
import { computed, ref, watch } from "vue"
import { formatDate, formatDateTime } from "../../utils/format"
import { fmtTemplate } from "../../utils/i18nFormat"
import { secretSeverityVariant } from "../../utils/secretScan"
import { secretSeverityLabel, secretRuleLabel } from "../../utils/secretRules"
import HelpPopover from "../common/HelpPopover.vue"
import Checkbox from "@/components/Checkbox.vue"
import Tag from "@/components/Tag.vue"

type SeverityFilter = "all" | SecretSeverity
type StatusFilter = "all" | SecretFindingStatus

const props = defineProps<{
  i18n: Record<string, any>
  /** 当前模式允许展示的全部命中（尚未按严重度/状态筛选） */
  items: SecretFindingView[]
  mode: SecretScanViewMode
  selected: Set<string>
  plannedIds: Set<string>
  activeId: string | null
}>()

const emit = defineEmits<{
  toggleSelected: [id: string]
  setSelected: [ids: string[]]
  open: [id: string]
}>()

const severityFilter = ref<SeverityFilter>("all")
const statusFilter = ref<StatusFilter>("all")

watch(() => props.mode, () => {
  statusFilter.value = "all"
})
watch(() => props.items.map((item) => item.finding.id).join("\n"), () => {
  // 标记/重扫让某些档位为空时，回到可见的“全部”，避免停在空筛选页误以为没有命中。
  if (statusFilter.value !== "all" && !props.items.some((item) => item.status === statusFilter.value)) {
    statusFilter.value = "all"
  }
})

const statusTabs = computed(() => {
  const counts: Record<SecretFindingStatus, number> = { pending: 0, changed: 0, cleaned: 0, falsePositive: 0 }
  for (const item of props.items) counts[item.status]++
  const tabs: Array<{ value: StatusFilter, label: string, count: number }> = [
    { value: "all", label: props.i18n.repoCleanSecretFilterAll, count: props.items.length },
    { value: "pending", label: props.i18n.repoCleanSecretStatusPending, count: counts.pending },
    { value: "changed", label: props.i18n.repoCleanSecretStatusChanged, count: counts.changed },
    { value: "cleaned", label: props.i18n.repoCleanSecretStatusCleaned, count: counts.cleaned },
    { value: "falsePositive", label: props.i18n.repoCleanSecretStatusFalsePositive, count: counts.falsePositive },
  ]
  return tabs.filter((tab) => tab.value === "all" || tab.count !== 0)
})

/** 先按状态筛（仅“含已标记”模式），再按严重度筛；两处的数字都用同一个筛选池计算 */
const statusPool = computed(() => {
  if (props.mode !== "all" || statusFilter.value === "all") return props.items
  return props.items.filter((item) => item.status === statusFilter.value)
})

const severityTabs = computed(() => {
  const counts: Record<SecretSeverity, number> = { critical: 0, high: 0, medium: 0 }
  for (const item of statusPool.value) counts[item.finding.severity]++
  const tabs: Array<{ value: SeverityFilter, label: string, count: number }> = [
    { value: "all", label: props.i18n.repoCleanSecretFilterAll, count: statusPool.value.length },
    { value: "critical", label: severityLabel("critical"), count: counts.critical },
    { value: "high", label: severityLabel("high"), count: counts.high },
    { value: "medium", label: severityLabel("medium"), count: counts.medium },
  ]
  return tabs.filter((tab) => tab.value === "all" || tab.count > 0)
})

const filtered = computed(() => {
  if (severityFilter.value === "all") return statusPool.value
  return statusPool.value.filter((item) => item.finding.severity === severityFilter.value)
})

watch(severityTabs, (tabs) => {
  if (!tabs.some((tab) => tab.value === severityFilter.value) && severityFilter.value !== "all") {
    severityFilter.value = "all"
  }
})

const selectedFilteredCount = computed(() => filtered.value.filter((item) => props.selected.has(item.finding.id)).length)
const selectedAllFiltered = computed(() => filtered.value.length > 0 && selectedFilteredCount.value === filtered.value.length)

function toggleSelectAll(): void {
  const visibleIds = filtered.value.map((item) => item.finding.id)
  const next = new Set(props.selected)
  if (selectedAllFiltered.value) {
    for (const id of visibleIds) next.delete(id)
  } else {
    for (const id of visibleIds) next.add(id)
  }
  emit("setSelected", [...next])
}

const SEVERITY_TEXT_KEY: Record<SecretSeverity, string> = {
  critical: "repoCleanSecretSeverityCritical",
  high: "repoCleanSecretSeverityHigh",
  medium: "repoCleanSecretSeverityMedium",
}

function severityText(severity: SecretSeverity): string {
  return String(props.i18n[SEVERITY_TEXT_KEY[severity]] ?? "")
}

function severityLabel(severity: SecretSeverity): string {
  return secretSeverityLabel(props.i18n, severity)
}

function severityVariant(severity: SecretSeverity): "danger" | "warning" | "secondary" {
  return secretSeverityVariant(severity)
}

function ruleLabel(finding: SecretFinding): string {
  return secretRuleLabel(props.i18n, finding.ruleId)
}

function pathText(finding: SecretFinding): string {
  return finding.line > 0 ? `${finding.path}:${finding.line}` : finding.path
}

function shortCommit(commit: string): string {
  return commit.slice(0, 8)
}

function occurrencesText(finding: SecretFinding): string {
  return fmtTemplate(props.i18n.repoCleanSecretOccurrences, finding.occurrences)
}

const STATUS_KEY: Record<SecretFindingStatus, string> = {
  pending: "repoCleanSecretStatusPending",
  changed: "repoCleanSecretStatusChanged",
  cleaned: "repoCleanSecretStatusCleaned",
  falsePositive: "repoCleanSecretStatusFalsePositive",
}

function statusText(status: SecretFindingStatus): string {
  return String(props.i18n[STATUS_KEY[status]] ?? "")
}

function statusVariant(status: SecretFindingStatus): "secondary" | "danger" | "success" | "default" {
  if (status === "cleaned") return "success"
  if (status === "changed") return "danger"
  if (status === "falsePositive") return "default"
  return "secondary"
}

const severityHelpItems = computed(() => [
  { icon: "mdi:shield-alert-outline", text: severityText("critical") },
  { icon: "mdi:alert-circle-outline", text: severityText("high") },
  { icon: "mdi:information-outline", text: severityText("medium") },
  { icon: "mdi:flask-outline", text: String(props.i18n.repoCleanSecretSeverityDowngrade ?? "") },
])
</script>

<style lang="scss">
@use "../../styles/SecretFindingList.scss";
</style>
