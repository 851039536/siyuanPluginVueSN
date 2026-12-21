<!-- Git 推送/拉取操作输出面板：运行中单行汇总过程状态，完成后展示结构化结果，失败时提供 AI 错误分析入口 -->
<template>
  <!-- 过程视图：有真实流水线时展示阶段链；否则退回旧单行汇总（旧结果此时暂不展示，避免误导） -->
  <div
    v-if="lanes?.length"
    class="gp-output"
  >
    <div class="gp-output-scroll gp-output-scroll--pipeline">
      <OpPipeline
        :lanes="lanes"
        :i18n="i18n"
        :scope="projectId"
      />
      <div class="gp-console-line gp-console-line--run gp-pipeline-elapsed">
        <span class="gp-console-action">{{ runningText }}</span>
        <span class="gp-console-elapsed">{{ elapsed }}s</span>
      </div>
    </div>
  </div>
  <div
    v-else-if="runningStates?.length"
    class="gp-output"
  >
    <div class="gp-output-scroll">
      <!-- 运行中过程行：旋转图标 + 进行中文案 + 平台名列表 + 实时累计耗时 -->
      <div class="gp-console-line gp-console-line--run">
        <Icon
          icon="mdi:loading"
          height="12"
          class="gp-spin"
        />
        <span class="gp-console-action">{{ runningText }}</span>
        <span class="gp-console-remotes">{{ runningLabels }}</span>
        <span class="gp-console-elapsed">{{ elapsed }}s</span>
      </div>
    </div>
  </div>
  <!-- 结果视图：操作完成后展示 -->
  <div
    v-else-if="rows.length"
    class="gp-output"
  >
    <!-- 结果摘要头行：一眼看出「成功 / 失败 / 跳过」的整体结论与平台分布，
         避免用户必须逐行读控制台输出来判断这次推送到底成没成。
         左侧状态点 + 结论文案，右侧为各状态计数。 -->
    <div
      class="gp-output-head"
      :class="`gp-output-head--${outcome.type}`"
    >
      <Icon
        :icon="outcome.icon"
        height="12"
      />
      <span class="gp-output-head-text">{{ outcome.text }}</span>
      <span class="gp-output-head-counts">{{ outcome.counts }}</span>
      <span
        v-if="autoCloseRemainingSeconds > 0"
        class="gp-output-autoclose"
      >{{ i18n.autoCloseIn.replace("{0}", String(autoCloseRemainingSeconds)) }}</span>
      <!-- 关闭按钮：结果（尤其成功输出）会一直留在卡片上占高度，必须给用户显式关闭入口 -->
      <Button
        class="gp-output-close"
        variant="ghost"
        size="xsmall"
        dense
        icon="close"
        :title="i18n.close"
        @click.stop="emit('clear')"
      />
    </div>
    <div class="gp-output-scroll">
      <!-- 逐平台结果行：状态图标 + 平台名 + 摘要 + 耗时 + 校验结论全部收在一行；
           摘要与整体结论重复时不再逐行复述，只保留有信息量的 git 输出 -->
      <div class="gp-result-list">
        <div
          v-for="row in rows"
          :key="row.key"
          class="gp-result-row"
          :class="`gp-result-row--${row.status}`"
        >
          <div class="gp-result-main">
            <Icon
              :icon="row.icon"
              height="12"
              class="gp-result-icon"
            />
            <span
              class="gp-result-name"
              :title="row.label"
            >{{ row.label }}</span>
            <span
              v-if="row.statusText"
              class="gp-result-status"
            >{{ row.statusText }}</span>
            <span
              v-else-if="row.summary"
              class="gp-result-summary"
              :title="row.summary"
            >{{ row.summary }}</span>
            <span
              v-if="row.duration"
              class="gp-result-duration"
              :title="row.durationTitle"
            >{{ row.duration }}</span>
            <!-- 推送后逐端校验结论：紧随耗时同行展示，避免单独占一行把结果列表拉长 -->
            <span
              v-if="row.verifyText"
              class="gp-result-verify"
              :class="`gp-result-verify--${row.verifyStatus}`"
              :title="row.verifyText"
            >{{ row.verifyText }}</span>
          </div>
          <div
            v-for="(text, idx) in row.outLines"
            :key="`out-${idx}`"
            class="gp-result-detail gp-result-detail--out"
          >{{ text }}</div>
          <div
            v-for="(text, idx) in row.errLines"
            :key="`err-${idx}`"
            class="gp-result-detail gp-result-detail--err"
          >{{ text }}</div>
        </div>
      </div>
    </div>
    <!-- 存在失败条目时显示 AI 分析按钮；推送后校验发现未追平的端时给出只重推入口 -->
    <div
      v-if="hasFailed || staleKeys.length > 0"
      class="gp-output-ai"
    >
      <Button
        v-if="staleKeys.length > 0"
        class="gp-output-ai-btn"
        variant="ghost"
        size="xsmall"
        dense
        icon="refresh"
        :title="i18n.retryStaleHint"
        @click="emit('retryStale', staleKeys)"
      >
        {{ i18n.retryStale }}
      </Button>
      <!-- "AI 分析"（tooltip：分析失败原因与解决方案） -->
      <Button
        v-if="hasFailed"
        class="gp-output-ai-btn"
        variant="ghost"
        size="xsmall"
        dense
        icon="sparkles"
        :title="i18n.aiAnalyze"
        @click="showAiDialog = true"
      >
        {{ i18n.aiAnalyze }}
      </Button>
    </div>
    <!-- AI 错误分析弹窗（自包含，父只管开关） -->
    <AiErrorAnalysisDialog
      v-if="showAiDialog"
      :i18n="i18n"
      :project-name="projectName"
      :action="action"
      :entries="entries"
      @close="showAiDialog = false"
    />
  </div>
</template>

<script setup lang="ts">
import type { PushOutputEntry } from "../../composables/useGitOps"
import type { OpPipelineLane } from "../../types/pipeline"
import type { PlatformKey } from "../../types/meta"
import { Icon } from "@iconify/vue"
import { computed, onMounted, onUnmounted, ref, watch } from "vue"
import { TimerRegistry } from "@/utils/timerRegistry"
import Button from "@/components/Button.vue"
import { useSuccessAutoClose } from "../../composables/useSuccessAutoClose"
import { DEFAULT_SUCCESS_AUTO_CLOSE_SECONDS } from "../../types/feedbackPrefs"
import { formatDuration } from "../../utils/pipelineGraph"
import AiErrorAnalysisDialog from "./AiErrorAnalysisDialog.vue"
import OpPipeline from "./OpPipeline.vue"

/** stdout 预览截断上限（字符数） */
const MAX_STDOUT_PREVIEW = 500

/** 结果行状态：取消与跳过共用中性色（均非失败） */
type ResultRowStatus = "ok" | "fail" | "skip"

/** 单平台结果行视图模型（模板只消费界面所需的展示字段，判定逻辑全部前置） */
interface ResultRow {
  key: string
  label: string
  status: ResultRowStatus
  icon: string
  /** 跳过/取消的显式状态词（成功/失败由图标与头行表达，不重复文字） */
  statusText: string
  /** 有信息量的 git 摘要（与整体结论重复的兜底文案已剔除） */
  summary: string
  duration: string
  durationTitle: string
  verifyText: string
  verifyStatus: ResultRowStatus | "out" | ""
  outLines: string[]
  errLines: string[]
}

const props = defineProps<{
  entries: PushOutputEntry[]
  /** 面板内 i18n 文案（AI 分析按钮/弹窗文案） */
  i18n: Record<string, any>
  /** 当前项目名（AI 分析上下文） */
  projectName: string
  /** 当前项目 id（流水线联动高亮的 scope；缺省不参与联动） */
  projectId?: string
  /** 操作类型：推送或拉取（AI 分析上下文 + 弹窗徽标 + 进行中文案选择） */
  action: "push" | "pull"
  /** 运行中的平台实时状态（非空 = 操作进行中，渲染过程视图替代旧结果） */
  runningStates?: { key: string, label: string }[]
  /** 运行中的真实阶段流水线（优先于单行过程视图展示） */
  lanes?: OpPipelineLane[]
  /** 成功结果自动关闭秒数（0 = 不自动关闭）；错误/待重推/未确认结果不进入倒计时 */
  autoCloseSeconds?: number
}>()

const emit = defineEmits<{
  /** 关闭当前结果面板（清除该操作的输出记录，避免成功结果长期占据卡片高度） */
  clear: []
  /** 只重推未追平的端（推送后逐端校验判为 mismatch 的平台） */
  retryStale: [keys: PlatformKey[]]
}>()

/** 推送后校验未追平的平台（仅本次推送成功但远端 head 与本地不一致的条目） */
const staleKeys = computed<PlatformKey[]>(() =>
  (props.entries ?? [])
    .filter((e) => e.ok && !e.skipped && e.verify === "mismatch")
    .map((e) => e.platform),
)

/** 是否存在失败条目（非跳过、非取消且失败，控制 AI 分析按钮显隐） */
const hasFailed = computed(() =>
  (props.entries ?? []).some((e) => !e.ok && !e.skipped && !e.canceled),
)

/**
 * 结果摘要：把「本次操作整体怎么样」压缩成一行。
 * 三态优先级 —— 有失败 → 失败；全跳过/全取消 → 跳过；否则成功。
 * counts 只列非零项，避免成功时出现「失败 0 · 跳过 0」的噪音。
 */
const outcome = computed(() => {
  const all = props.entries ?? []
  const ok = all.filter((e) => e.ok && !e.skipped).length
  const failed = all.filter((e) => !e.ok && !e.skipped && !e.canceled).length
  const skipped = all.filter((e) => e.skipped).length
  const canceled = all.filter((e) => e.canceled).length

  const type = failed > 0 ? "fail" : ok === 0 && (skipped > 0 || canceled > 0) ? "skip" : "ok"
  const actionText = props.action === "push" ? props.i18n.push : props.i18n.pull
  // i18n 键缺失时跳过该计数，避免把 "undefined 1" 渲染进摘要
  const countOf = (key: string, n: number): string => {
    const label = String(props.i18n[key] ?? "")
    return n > 0 && label ? `${label} ${n}` : ""
  }
  const counts = [
    countOf("done", ok),
    countOf("failed", failed),
    countOf("opSkipped", skipped),
    countOf("canceled", canceled),
  ].filter(Boolean).join(" · ")

  // 结论文案走带占位符的模板键：直接拼接「动作词 + 结果词」在英文下会粘成 "PushDone"/"PullFailed"
  // （中文因无需分隔符恰好可读，属跨语言缺陷），模板键让各语言自行决定语序与间隔
  const resultTemplate = type === "ok"
    ? props.i18n.opResultOk
    : type === "fail"
      ? props.i18n.opResultFail
      : canceled > 0 && skipped === 0
        ? props.i18n.opResultCanceled
        : props.i18n.opResultSkip

  return {
    type,
    icon: type === "ok" ? "mdi:check-circle" : type === "fail" ? "mdi:alert-circle" : "mdi:minus-circle-outline",
    text: String(resultTemplate).replace("{0}", actionText),
    counts,
  }
})

/** 进行中文案：按操作类型取既有 i18n 键 */
const runningText = computed(() => (props.action === "push" ? props.i18n.pushing : props.i18n.pulling))

/** 运行中平台名汇总：单行展示当前仍在推送/拉取的平台（逐平台完成的自动从列表滑出） */
const runningLabels = computed(() =>
  (props.runningStates ?? []).map((r) => r.label).join(" · "),
)

// ── 运行中实时累计耗时（过程视图行尾显示 "Ns"）──

/** 定时器统一托管（TimerRegistry，随组件卸载清理） */
const elapsedTimer = new TimerRegistry()
/** 已累计秒数（过程视图实时刷新显示） */
const elapsed = ref(0)
/** 操作批次开始时间戳 */
let startTime = 0

/** 是否正在进行中（多平台逐个完成时数组长度会 2→1→0，只看「有无运行」避免中途误复位计时） */
const isRunning = computed(() =>
  (props.lanes?.length ?? 0) > 0 || (props.runningStates?.length ?? 0) > 0,
)

/** 随「有无运行」启停计时：空闲→运行开始累计，运行→空闲停止并复位。
 *  不能 watch 数组长度：多远程推送时逐平台完成会让长度 2→1，若据此重启计时，
 *  显示的累计耗时会每次掉回 0s，失去「本次操作总耗时」的意义。 */
function syncElapsedTimer() {
  elapsedTimer.clearAll()
  elapsed.value = 0
  if (isRunning.value) {
    startTime = Date.now()
    elapsedTimer.setInterval(() => {
      elapsed.value = Math.floor((Date.now() - startTime) / 1000)
    }, 1000)
  }
}

watch(isRunning, syncElapsedTimer)
// 视图切换回来时若操作仍在进行，补齐计时
onMounted(syncElapsedTimer)
onUnmounted(() => elapsedTimer.clearAll())

/** AI 分析弹窗开关 */
const showAiDialog = ref(false)

/** 截断超长输出预览：头尾各留一段——长日志/进度会把结论挤到末尾，只留头会丢掉失败原因 */
function truncate(text: string): string {
  if (text.length <= MAX_STDOUT_PREVIEW) return text
  const head = Math.floor(MAX_STDOUT_PREVIEW * 0.4)
  return `${text.slice(0, head)}…\n…${text.slice(-(MAX_STDOUT_PREVIEW - head))}`
}

/** 与整体结论重复的兜底摘要（如「推送完成」）：逐行复述只会制造噪音 */
const genericSummaries = computed(() => {
  const actionText = String(props.action === "push" ? props.i18n.opPush : props.i18n.opPull)
  return new Set(
    [props.i18n.opResultOk, props.i18n.opResultFail]
      .map((template) => String(template ?? "").replace("{0}", actionText))
      .filter(Boolean),
  )
})

/** 单条结果 → 结果行视图模型 */
function entryToRow(entry: PushOutputEntry): ResultRow {
  // 取消与跳过共用中性色：它不是失败，不该出现红色告警
  const status: ResultRowStatus = entry.canceled || entry.skipped ? "skip" : entry.ok ? "ok" : "fail"
  const statusText = entry.canceled
    ? String(props.i18n.canceled ?? "")
    : entry.skipped ? String(props.i18n.opSkipped ?? "") : ""
  const hasDetail = Boolean(entry.fullStdout || entry.fullStderr)
  const rawSummary = String(entry.summary ?? "").trim()
  // 有原始输出时摘要即其首行；无输出且摘要只是整体结论时都不再重复展示
  const summary = !hasDetail && rawSummary && !genericSummaries.value.has(rawSummary) ? rawSummary : ""
  const hasDuration = !entry.skipped && !entry.canceled && entry.duration > 0
  const verifyText = entry.verify === "synced"
    ? String(props.i18n.verifySynced ?? "")
    : entry.verify === "mismatch"
      ? String(props.i18n.verifyMismatch ?? "")
      : entry.verify === "unconfirmed" ? String(props.i18n.verifyUnconfirmed ?? "") : ""

  return {
    key: entry.platform,
    label: entry.label,
    status,
    icon: status === "ok" ? "mdi:check-circle" : status === "fail" ? "mdi:alert-circle" : "mdi:minus-circle-outline",
    statusText,
    summary,
    duration: hasDuration ? formatDuration(entry.duration) : "",
    durationTitle: hasDuration ? `${entry.duration}ms` : "",
    verifyText,
    verifyStatus: entry.verify === "synced" ? "ok" : entry.verify === "mismatch" ? "fail" : entry.verify ? "out" : "",
    outLines: entry.fullStdout ? truncate(entry.fullStdout).trimEnd().split("\n") : [],
    errLines: entry.fullStderr ? truncate(entry.fullStderr).trimEnd().split("\n") : [],
  }
}

/** 全部结果 → 结果行列表 */
const rows = computed<ResultRow[]>(() => (props.entries ?? []).map(entryToRow))

// ── 推送成功后倒计时收起结果 ──

/**
 * 自动关闭条件：仅推送、已结束、整体成功，且不存在需要用户处理的状态。
 * 未追平（可重推）与未确认（无法读取远端）都必须保留面板，否则用户来不及看到处理入口。
 */
const autoCloseEligible = computed(() =>
  props.action === "push"
  && !isRunning.value
  && rows.value.length > 0
  && outcome.value.type === "ok"
  && staleKeys.value.length === 0
  && !(props.entries ?? []).some((e) => e.verify === "unconfirmed"),
)

const { remainingSeconds: autoCloseRemainingSeconds } = useSuccessAutoClose({
  eligible: () => autoCloseEligible.value,
  seconds: () => props.autoCloseSeconds ?? DEFAULT_SUCCESS_AUTO_CLOSE_SECONDS,
  resetKey: () => props.entries,
  onClose: () => emit("clear"),
})
</script>
