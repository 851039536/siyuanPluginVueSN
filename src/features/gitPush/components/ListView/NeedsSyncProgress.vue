<!-- 「需同步」检查进度条：阶段 + 计数 + 进度条 + 停止按钮（数据全部来自根组件的 useNeedsSyncCheck） -->
<template>
  <div
    class="gp-needs-sync-progress"
    role="status"
    aria-live="polite"
  >
    <Icon
      icon="mdi:loading"
      height="12"
      class="gp-spin gp-needs-sync-progress-icon"
    />
    <span class="gp-needs-sync-progress-text">{{ text }}</span>
    <ProgressBar
      class="gp-needs-sync-progress-bar"
      :value="percent"
      :mode="mode"
      :show-value="false"
      size="xsmall"
    />
    <span
      v-if="failedText"
      class="gp-needs-sync-progress-failed"
    >{{ failedText }}</span>
    <span
      v-if="active"
      class="gp-needs-sync-progress-elapsed"
    >{{ elapsedText }}</span>
    <Button
      v-if="active"
      variant="ghost"
      size="xsmall"
      dense
      @click="emit('cancel')"
    >
      {{ i18n.needsSyncProgressStop }}
    </Button>
  </div>
</template>

<script setup lang="ts">
// 纯渲染：不持有计时器/取消控制器，阶段文案与计数都来自 progress
import type { NeedsSyncProgressView } from "../../types/syncProgress"
import { computed } from "vue"
import { Icon } from "@iconify/vue"
import Button from "@/components/Button.vue"
import ProgressBar from "@/components/ProgressBar.vue"
import { isNeedsSyncActivePhase } from "../../types/syncProgress"
import { fmtTemplate } from "../../utils/i18nFormat"

const props = defineProps<{
  i18n: Record<string, any>
  progress: NeedsSyncProgressView
}>()

const emit = defineEmits<{
  cancel: []
}>()

/** 正在检查（准备 / 本地补载 / 远程 fetch）；done / canceled / idle 不显示停止按钮 */
const active = computed(() => isNeedsSyncActivePhase(props.progress.phase))

/** 当前阶段的进度分子/分母：本地阶段看 local，远程阶段看 remote */
const counters = computed(() => {
  const p = props.progress
  if (p.phase === "local") return p.local
  return p.remote
})

/** 有总数才显示确定态；准备阶段或总数未知时用不定态扫过 */
const percent = computed(() => {
  const { done, total } = counters.value
  if (total <= 0) return 0
  return Math.round((done / total) * 100)
})

const mode = computed<"determinate" | "indeterminate">(() =>
  counters.value.total > 0 ? "determinate" : "indeterminate",
)

/** 阶段文案（{0}/{1} 由 fmtTemplate 统一替换，与全库占位约定一致） */
const text = computed(() => {
  const p = props.progress
  switch (p.phase) {
    case "preparing":
      return props.i18n.needsSyncProgressPreparing as string
    case "local":
      return fmtTemplate(props.i18n.needsSyncLocalProgress as string, p.local.done, p.local.total)
    case "remote":
      return fmtTemplate(props.i18n.needsSyncRemoteProgress as string, p.remote.done, p.remote.total)
    case "canceled": {
      // 本地阶段就被取消时 remote 还没开始，剩余数必须看 local，否则会谎报「剩余 0 个」
      const remaining = p.remote.total > 0
        ? Math.max(0, p.remote.total - p.remote.done)
        : Math.max(0, p.local.total - p.local.done)
      return fmtTemplate(props.i18n.needsSyncProgressCanceled as string, remaining)
    }
    case "done":
      if (p.budgetExceeded) {
        return fmtTemplate(props.i18n.needsSyncProgressBudget as string, p.remote.skipped)
      }
      return fmtTemplate(
        props.i18n.needsSyncProgressDone as string,
        p.remote.done,
        p.remote.total,
        Math.round(p.elapsedMs / 1000),
      )
    default:
      return ""
  }
})

/** 失败数只在远程阶段且确实有失败时出现 */
const failedText = computed(() =>
  props.progress.remote.failed > 0
    ? fmtTemplate(props.i18n.needsSyncProgressFailed as string, props.progress.remote.failed)
    : "",
)

const elapsedText = computed(() =>
  fmtTemplate(
    props.i18n.needsSyncProgressElapsed as string,
    Math.max(0, Math.round(props.progress.elapsedMs / 1000)),
  ),
)
</script>

<style lang="scss">
@use "../../styles/NeedsSyncProgress.scss";
</style>
