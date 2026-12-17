<!-- 敏感信息扫描栏：范围 + “扫描待处理”/“不论标记全部重扫” + 进度 -->
<template>
  <div class="grcp-secrets-head">
    <div class="grcp-secrets-title">
      <Icon
        icon="mdi:shield-key"
        height="14"
      />
      <span>{{ i18n.repoCleanSecretTitle }}</span>
      <span
        v-if="result"
        class="grcp-section-count"
      >{{ result.findings.length }}</span>
      <HelpPopover
        :i18n="i18n"
        :title="i18n.repoCleanSecretHelpTitle"
        :items="helpItems"
        placement="down"
      />
    </div>

    <div class="grcp-secrets-controls">
      <Select
        :model-value="scope"
        class="grcp-secrets-scope"
        size="xsmall"
        :options="scopeOptions"
        :disabled="scanning"
        @change="onScopeChange"
      />
      <Button
        v-if="!scanning"
        variant="primary"
        size="xsmall"
        dense
        icon="magnify"
        :disabled="busy"
        @click="emit('run', 'pending', scope)"
      >{{ result ? i18n.repoCleanSecretScanPendingRerun : i18n.repoCleanSecretScanPending }}</Button>
      <Button
        v-if="!scanning"
        variant="ghost"
        size="xsmall"
        dense
        icon="magnify"
        :title="i18n.repoCleanSecretScanAllTip"
        :disabled="busy"
        @click="emit('run', 'all', scope)"
      >{{ i18n.repoCleanSecretScanAll }}</Button>
      <Button
        v-if="!scanning && result && !autoPrune"
        variant="ghost"
        size="xsmall"
        dense
        icon="refresh"
        :title="i18n.repoCleanSecretPruneTip"
        :aria-label="i18n.repoCleanSecretPruneRun"
        :disabled="busy || pruning"
        @click="emit('prune', scope)"
      />
      <Button
        v-if="scanning"
        variant="ghost"
        size="xsmall"
        dense
        icon="close"
        @click="emit('cancel')"
      >{{ i18n.repoCleanSecretCancel }}</Button>
    </div>
  </div>

  <p class="grcp-secrets-intro">
    {{ i18n.repoCleanSecretIntro }}
  </p>
  <p class="grcp-secrets-policy">
    {{ i18n.repoCleanSecretScanPolicy }}
  </p>

  <div
    v-if="scanning"
    class="grcp-secrets-progress"
  >
    <span class="grcp-secrets-progress-text">{{ progressText }}</span>
    <ProgressBar
      :value="progressPercent"
      :mode="progress.totalCommits > 0 ? 'determinate' : 'indeterminate'"
      :show-value="false"
      size="xsmall"
    />
  </div>
</template>

<script setup lang="ts">
// 敏感信息扫描栏（只管 scan 入口与进度，不读密钥/标记内容）
import type { SecretScanProgress, SecretScanResult, SecretScanScope, SecretScanViewMode } from "../../types"
import { Icon } from "@iconify/vue"
import { computed } from "vue"
import { fmtTemplate } from "../../utils/i18nFormat"
import { secretScopeOptions } from "../../utils/secretScan"
import HelpPopover from "../common/HelpPopover.vue"
import Button from "@/components/Button.vue"
import ProgressBar from "@/components/ProgressBar.vue"
import Select from "@/components/Select.vue"

const props = defineProps<{
  i18n: Record<string, any>
  scope: SecretScanScope
  scanning: boolean
  busy: boolean
  result: SecretScanResult | null
  progress: SecretScanProgress
  autoPrune: boolean
  pruning: boolean
}>()

const emit = defineEmits<{
  run: [mode: SecretScanViewMode, scope: SecretScanScope]
  prune: [scope: SecretScanScope]
  cancel: []
  "update:scope": [scope: SecretScanScope]
}>()

const scopeOptions = computed(() => secretScopeOptions(props.i18n))

const helpItems = computed(() => [
  { icon: "mdi:shield-lock-outline", text: String(props.i18n.repoCleanSecretHelpScope ?? "") },
  { icon: "mdi:alert-circle-outline", text: String(props.i18n.repoCleanSecretHelpHeuristic ?? "") },
  { icon: "mdi:shield-key", text: String(props.i18n.repoCleanSecretHelpRemediate ?? "") },
  { icon: "mdi:lock-outline", text: String(props.i18n.repoCleanSecretHelpPrivacy ?? "") },
])

const progressText = computed(() => {
  if (props.progress.phase === "count") return props.i18n.repoCleanSecretPreparing
  if (props.progress.phase === "head") return props.i18n.repoCleanSecretHeadCheck
  return fmtTemplate(
    props.i18n.repoCleanSecretProgress,
    props.progress.scannedCommits,
    props.progress.totalCommits,
    props.progress.findings,
  )
})

const progressPercent = computed(() => {
  const total = props.progress.totalCommits
  if (total <= 0) return 0
  return Math.min(100, Math.round((props.progress.scannedCommits / total) * 100))
})

function onScopeChange(value: string | number | boolean | null): void {
  if (value === "all" || value === "recent") emit("update:scope", value)
}
</script>

<style lang="scss">
@use "../../styles/SecretScanToolbar.scss";
</style>
