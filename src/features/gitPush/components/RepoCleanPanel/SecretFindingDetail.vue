<!-- 敏感信息单条详情：查看命中 + 自定义处置方式 + 人工标记（原文始终不进入模板） -->
<template>
  <div class="grcp-secret-detail-panel">
    <div class="grcp-secret-detail-head">
      <div class="grcp-secret-detail-title">
        <Tag
          :variant="severityVariant(item.finding.severity)"
          size="xsmall"
        >{{ severityLabel(item.finding.severity) }}</Tag>
        <span class="grcp-secret-detail-rule">{{ ruleLabel(item.finding) }}</span>
      </div>
      <Button
        variant="ghost"
        size="xsmall"
        dense
        icon="close"
        :aria-label="i18n.repoCleanSecretCloseDetail"
        :title="i18n.repoCleanSecretCloseDetail"
        @click="emit('close')"
      />
    </div>

    <div class="grcp-secret-detail-identity">
      <code
        class="grcp-secret-detail-value"
        :title="i18n.repoCleanSecretPrivacy"
      >{{ item.finding.masked }}</code>
      <span class="grcp-secret-detail-muted">{{ occurrencesText }}</span>
      <Tag
        :variant="statusVariant(item.status)"
        size="xsmall"
      >{{ statusText(item.status) }}</Tag>
    </div>

    <div
      v-if="item.status === 'changed'"
      class="grcp-secrets-warning grcp-secrets-warning--danger grcp-secret-detail-warning"
    >
      <Icon
        icon="mdi:alert-circle-outline"
        height="12"
      />
      <span>{{ i18n.repoCleanSecretStatusChangedTip }}</span>
    </div>

    <div
      v-if="item.mark"
      class="grcp-secret-mark-now"
    >
      <span>{{ fmtTemplate(i18n.repoCleanSecretMarkedAt, formatDateTime(item.mark.markedAt)) }}</span>
      <Button
        variant="ghost"
        size="xsmall"
        dense
        icon="refresh"
        :disabled="busy"
        @click="emit('unmark', item.finding)"
      >{{ i18n.repoCleanSecretUnmark }}</Button>
    </div>

    <section class="grcp-secret-detail-section">
      <h4>{{ i18n.repoCleanSecretDetailContent }}</h4>
      <div class="grcp-secret-detail-row">
        <span class="grcp-secret-detail-label">{{ i18n.repoCleanSecretDetailContext }}</span>
        <code
          v-if="item.finding.context"
          class="grcp-secret-context"
        >{{ item.finding.context }}</code>
        <span
          v-else
          class="grcp-secret-detail-muted"
        >{{ i18n.repoCleanSecretDetailNoContext }}</span>
        <Button
          v-if="item.finding.context"
          variant="ghost"
          size="xsmall"
          dense
          :icon="copiedKey === `context:${item.finding.id}` ? 'check' : 'contentCopy'"
          :title="i18n.repoCleanSecretCopyContext"
          @click="copyText(`context:${item.finding.id}`, item.finding.context ?? '')"
        />
      </div>
      <div class="grcp-secret-detail-row">
        <span class="grcp-secret-detail-label">{{ i18n.repoCleanSecretDetailPath }}</span>
        <code class="grcp-secret-detail-mono">{{ pathText(item.finding) }}</code>
        <Button
          variant="ghost"
          size="xsmall"
          dense
          :icon="copiedKey === `path:${item.finding.id}` ? 'check' : 'contentCopy'"
          :title="i18n.repoCleanSecretCopyPath"
          @click="copyText(`path:${item.finding.id}`, pathText(item.finding))"
        />
      </div>
      <div class="grcp-secret-detail-row">
        <span class="grcp-secret-detail-label">{{ i18n.repoCleanSecretDetailCommit }}</span>
        <code class="grcp-secret-detail-mono">{{ item.finding.commit }}</code>
        <span class="grcp-secret-detail-muted">{{ item.finding.commitSubject }}</span>
        <Button
          variant="ghost"
          size="xsmall"
          dense
          :icon="copiedKey === `hash:${item.finding.id}` ? 'check' : 'contentCopy'"
          :title="i18n.repoCleanSecretCopyCommit"
          @click="copyText(`hash:${item.finding.id}`, item.finding.commit)"
        />
      </div>
      <div class="grcp-secret-detail-row">
        <span class="grcp-secret-detail-label">{{ i18n.repoCleanSecretDetailAuthor }}</span>
        <span>{{ item.finding.author }}</span>
        <span class="grcp-secret-detail-muted">{{ formatDateTime(item.finding.committedAt) }}</span>
      </div>
      <div
        v-if="item.finding.locations.length > 1"
        class="grcp-secret-detail-row grcp-secret-detail-row--column"
      >
        <span class="grcp-secret-detail-label">{{ i18n.repoCleanSecretDetailLocations }}</span>
        <ul class="grcp-secret-locations">
          <li
            v-for="loc in item.finding.locations"
            :key="`${loc.commit}:${loc.path}:${loc.line}`"
          >
            <span class="grcp-secret-location-path">{{ pathText(loc) }}</span>
            <span class="grcp-secret-location-commit">{{ shortCommit(loc.commit) }}</span>
            <span class="grcp-secret-detail-muted">{{ formatDate(loc.committedAt) }}</span>
          </li>
        </ul>
      </div>
      <div class="grcp-secret-detail-row">
        <Button
          variant="ghost"
          size="xsmall"
          dense
          icon="textDiff"
          @click="emit('openCommitDiff', item.finding)"
        >{{ i18n.repoCleanSecretOpenCommitDiff }}</Button>
      </div>
      <p class="grcp-secret-detail-hint">{{ i18n.repoCleanSecretDetailHint }}</p>
    </section>

    <section
      v-if="canAutoClean"
      class="grcp-secret-detail-section grcp-secret-plan-editor"
    >
      <h4>{{ i18n.repoCleanSecretHandlingTitle }}</h4>
      <p class="grcp-secret-detail-hint">{{ handlingLead }}</p>
      <div
        class="grcp-secret-mode-choices"
        role="radiogroup"
        :aria-label="i18n.repoCleanSecretHandlingTitle"
      >
        <button
          type="button"
          role="radio"
          class="grcp-secret-mode"
          :class="{ 'is-active': choice === autoMode }"
          :aria-checked="choice === autoMode"
          :disabled="busy"
          @click="chooseMode(autoMode)"
        >{{ autoModeLabel }}</button>
        <button
          type="button"
          role="radio"
          class="grcp-secret-mode"
          :class="{ 'is-active': choice === 'manual' }"
          :aria-checked="choice === 'manual'"
          :disabled="busy"
          @click="chooseMode('manual')"
        >{{ i18n.repoCleanSecretModeManual }}</button>
      </div>

      <template v-if="choice === 'replace'">
        <label class="grcp-secret-field-label">{{ i18n.repoCleanSecretReplacementLabel }}</label>
        <Input
          size="small"
          :model-value="replacement"
          :placeholder="i18n.repoCleanSecretReplacementPlaceholder"
          :disabled="busy"
          @update:model-value="updateReplacement(String($event ?? ''))"
        />
        <div class="grcp-secret-replacement-presets">
          <button
            v-for="preset in replacementPresets"
            :key="preset.value"
            type="button"
            class="grcp-secret-preset"
            :disabled="busy"
            @click="updateReplacement(preset.value)"
          >{{ preset.label }}</button>
        </div>
        <p
          v-if="replacementError"
          class="grcp-secret-field-error"
        >{{ replacementError }}</p>
        <p class="grcp-secret-detail-hint">
          {{ fmtTemplate(i18n.repoCleanSecretReplaceScope, item.finding.occurrences) }}
        </p>
      </template>
      <div
        v-else-if="choice === 'deleteFile'"
        class="grcp-secret-delete-preview"
      >
        <div>
          <span class="grcp-secret-field-label">{{ i18n.repoCleanSecretDeleteGlobLabel }}</span>
          <code>{{ item.finding.deleteFileGlob }}</code>
        </div>
        <p class="grcp-secret-detail-hint">{{ i18n.repoCleanSecretDeleteGlobScope }}</p>
      </div>

      <div
        v-if="canAutoClean"
        class="grcp-secret-plan-actions"
      >
        <Button
          v-if="!entry"
          variant="primary"
          size="xsmall"
          dense
          icon="databaseRemoveOutline"
          :disabled="busy || choice === 'manual' || !!replacementError"
          @click="addToPlan"
        >{{ i18n.repoCleanSecretAddToPlan }}</Button>
        <Button
          v-if="entry"
          variant="ghost"
          size="xsmall"
          dense
          icon="close"
          :disabled="busy"
          @click="emit('setPlan', item.finding, null)"
        >{{ i18n.repoCleanSecretRemoveFromPlan }}</Button>
        <span
          v-if="entry"
          class="grcp-secret-detail-hint"
        >{{ i18n.repoCleanSecretInPlan }}</span>
      </div>
    </section>
    <div
      v-else
      class="grcp-secret-detail-section"
    >
      <h4>{{ i18n.repoCleanSecretHandlingTitle }}</h4>
      <p class="grcp-secret-detail-hint">{{ i18n.repoCleanSecretManualTip }}</p>
    </div>

    <section class="grcp-secret-detail-section grcp-secret-mark-box">
      <h4>{{ i18n.repoCleanSecretMarkTitle }}</h4>
      <p class="grcp-secret-detail-hint">{{ i18n.repoCleanSecretMarkIntro }}</p>
      <div class="grcp-secret-mark-actions">
        <Button
          variant="primary"
          size="xsmall"
          dense
          icon="checkCircleOutline"
          :disabled="!canMark || busy"
          :title="markDisabledTip"
          @click="emit('mark', item.finding, 'cleaned')"
        >{{ i18n.repoCleanSecretMarkCleaned }}</Button>
        <Button
          variant="ghost"
          size="xsmall"
          dense
          icon="eyeOff"
          :disabled="!canMark || busy"
          :title="markDisabledTip"
          @click="emit('mark', item.finding, 'falsePositive')"
        >{{ i18n.repoCleanSecretMarkFalsePositive }}</Button>
      </div>
      <p
        v-if="markError"
        class="grcp-secret-field-error"
      >{{ markError }}</p>
      <p
        v-else-if="!canMark"
        class="grcp-secret-detail-hint"
      >{{ markDisabledTip }}</p>
    </section>
  </div>
</template>

<script setup lang="ts">
// 敏感信息单条详情（组件只保存未加入计划时的编辑草稿；已加入计划后每次改动都回写父级草稿）
import type { SecretCleanDraft, SecretCleanPlanItem } from "../../utils/secretCleanPlan"
import type { SecretFindingView } from "../../utils/secretResolution"
import type { SecretFinding, SecretResolutionKind } from "../../types"
import { Icon } from "@iconify/vue"
import { computed, ref, watch } from "vue"
import { copyToClipboard } from "@/utils/domUtils"
import { formatDate, formatDateTime } from "../../utils/format"
import { fmtTemplate } from "../../utils/i18nFormat"
import { secretSeverityVariant } from "../../utils/secretScan"
import { secretSeverityLabel, secretRuleLabel } from "../../utils/secretRules"
import {
  DEFAULT_SECRET_REPLACEMENT,
  defaultSecretCleanDraft,
  validateSecretReplacement,
} from "../../utils/secretCleanPlan"
import type { SecretReplacementError } from "../../utils/secretCleanPlan"
import { useKeyedCopyFeedback } from "../../composables/useCopyFeedback"
import Button from "@/components/Button.vue"
import Input from "@/components/Input.vue"
import Tag from "@/components/Tag.vue"

type PlanChoice = "replace" | "deleteFile" | "manual"

const props = defineProps<{
  i18n: Record<string, any>
  item: SecretFindingView
  entry?: SecretCleanPlanItem
  busy: boolean
  marksUsable: boolean
  markError: string
}>()

const emit = defineEmits<{
  close: []
  mark: [finding: SecretFinding, kind: SecretResolutionKind]
  unmark: [finding: SecretFinding]
  setPlan: [finding: SecretFinding, draft: SecretCleanDraft | null]
  openCommitDiff: [finding: SecretFinding]
}>()

const { copiedKey, notifyCopied } = useKeyedCopyFeedback()

const canReplace = computed(() => props.item.finding.action === "replace" && !!props.item.finding.replaceRule)
const canDelete = computed(() => props.item.finding.action === "deleteFile" && !!props.item.finding.deleteFileGlob)
const canAutoClean = computed(() => canReplace.value || canDelete.value)
const autoMode = computed<"replace" | "deleteFile">(() => canReplace.value ? "replace" : "deleteFile")
const autoModeLabel = computed(() =>
  autoMode.value === "replace" ? props.i18n.repoCleanSecretModeReplace : props.i18n.repoCleanSecretModeDelete,
)

const choice = ref<PlanChoice>("manual")
const replacement = ref(DEFAULT_SECRET_REPLACEMENT)

function syncFromProps(): void {
  if (props.entry) {
    choice.value = props.entry.mode
    replacement.value = props.entry.replacement
    return
  }
  const draft = defaultSecretCleanDraft(props.item.finding)
  choice.value = draft?.mode ?? "manual"
  replacement.value = draft?.replacement ?? DEFAULT_SECRET_REPLACEMENT
}

watch(() => props.item.finding.id, syncFromProps, { immediate: true })
watch(
  () => [props.entry?.mode, props.entry?.replacement] as const,
  () => {
    if (!props.entry) return
    choice.value = props.entry.mode
    replacement.value = props.entry.replacement
  },
)

const replacementPresets = computed(() => [
  { label: String(props.i18n.repoCleanSecretReplacementDefault), value: DEFAULT_SECRET_REPLACEMENT },
  { label: String(props.i18n.repoCleanSecretReplacementRedacted), value: "[REDACTED]" },
])

const ERROR_KEY: Record<SecretReplacementError, string> = {
  empty: "repoCleanSecretReplacementEmpty",
  multiline: "repoCleanSecretReplacementMultiline",
  tooLong: "repoCleanSecretReplacementTooLong",
  separator: "repoCleanSecretReplacementSeparator",
  same: "repoCleanSecretReplacementSame",
  unsupported: "repoCleanSecretReplacementUnsupported",
}

const replacementError = computed(() => {
  if (choice.value !== "replace") return ""
  const code = validateSecretReplacement(props.item.finding, replacement.value)
  return code ? String(props.i18n[ERROR_KEY[code]] ?? "") : ""
})

const handlingLead = computed(() =>
  autoMode.value === "replace"
    ? props.i18n.repoCleanSecretHandlingReplaceLead
    : props.i18n.repoCleanSecretHandlingDeleteLead,
)

function draftOfChoice(): SecretCleanDraft | null {
  if (choice.value === "manual") return null
  return choice.value === "replace"
    ? { mode: "replace", replacement: replacement.value }
    : { mode: "deleteFile", replacement: "" }
}

function chooseMode(mode: PlanChoice): void {
  if (mode !== "manual" && mode !== autoMode.value) return
  choice.value = mode
  if (props.entry) emit("setPlan", props.item.finding, draftOfChoice())
}

function updateReplacement(value: string): void {
  replacement.value = value
  if (props.entry && choice.value === "replace") {
    emit("setPlan", props.item.finding, { mode: "replace", replacement: value })
  }
}

function addToPlan(): void {
  const draft = draftOfChoice()
  if (!draft) return
  if (draft.mode === "replace" && validateSecretReplacement(props.item.finding, draft.replacement)) return
  emit("setPlan", props.item.finding, draft)
}

const canMark = computed(() =>
  props.marksUsable && !!props.item.finding.resolutionKey && !!props.item.finding.evidence,
)

const markDisabledTip = computed(() => {
  if (props.busy) return props.i18n.repoCleanSecretMarkBusyTip
  if (!props.marksUsable || !props.item.finding.resolutionKey || !props.item.finding.evidence) {
    return props.i18n.repoCleanSecretMarkUnavailable
  }
  return props.i18n.repoCleanSecretMarkTip
})

const occurrencesText = computed(() => fmtTemplate(props.i18n.repoCleanSecretOccurrences, props.item.finding.occurrences))

function severityLabel(severity: SecretFindingView["finding"]["severity"]): string {
  return secretSeverityLabel(props.i18n, severity)
}

function severityVariant(severity: SecretFindingView["finding"]["severity"]): "danger" | "warning" | "secondary" {
  return secretSeverityVariant(severity)
}

function ruleLabel(finding: SecretFinding): string {
  return secretRuleLabel(props.i18n, finding.ruleId)
}

const STATUS_KEY: Record<SecretFindingView["status"], string> = {
  pending: "repoCleanSecretStatusPending",
  changed: "repoCleanSecretStatusChanged",
  cleaned: "repoCleanSecretStatusCleaned",
  falsePositive: "repoCleanSecretStatusFalsePositive",
}

function statusText(status: SecretFindingView["status"]): string {
  return String(props.i18n[STATUS_KEY[status]] ?? "")
}

function statusVariant(status: SecretFindingView["status"]): "secondary" | "danger" | "success" | "default" {
  if (status === "cleaned") return "success"
  if (status === "changed") return "danger"
  if (status === "falsePositive") return "default"
  return "secondary"
}

function pathText(item: { path: string, line: number }): string {
  return item.line > 0 ? `${item.path}:${item.line}` : item.path
}

function shortCommit(commit: string): string {
  return commit.slice(0, 8)
}

async function copyText(key: string, text: string): Promise<void> {
  if (!text) return
  const ok = await copyToClipboard(text)
  if (ok) notifyCopied(key)
}
</script>

<style lang="scss">
@use "../../styles/SecretFindingDetail.scss";
</style>
