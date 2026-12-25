<!-- gitPush 提交审阅 / 提交信息修正弹窗（同一窗体两页签：修正提交信息 / 改动审阅） -->
<template>
  <Teleport to="body">
    <Dialog
      class="gp-fix-dialog"
      :class="{ 'gp-fix-dialog--wide': contentTab === 'diff' }"
      :visible="true"
      :dismissable-mask="true"
      :close-label="i18n.close"
      @update:visible="emit('close')"
    >
      <template #header="{ headerId }">
        <!-- 同一窗体两个页签：修正提交信息 / 改动审阅（不再叠第二层弹窗） -->
        <div
          :id="headerId"
          class="gp-review-tabs"
          role="tablist"
        >
          <button
            type="button"
            role="tab"
            class="gp-review-tab"
            :class="{ 'is-active': contentTab === 'fix' }"
            :aria-selected="contentTab === 'fix'"
            @click="contentTab = 'fix'"
          >
            {{ i18n.ruleFixTitle }}
          </button>
          <button
            type="button"
            role="tab"
            class="gp-review-tab"
            :class="{ 'is-active': contentTab === 'diff' }"
            :aria-selected="contentTab === 'diff'"
            :disabled="loading || !project"
            @click="openReviewTab"
          >
            {{ i18n.diffStreamTitle }}
          </button>
        </div>
      </template>

      <div
        class="gp-dialog-body"
        :class="{ 'gp-fix-body--review': contentTab === 'diff' }"
      >
        <!-- 加载中 -->
        <div
          v-if="contentTab === 'fix' && loading"
          class="gp-loading"
        >
          <Loader />
        </div>

        <template v-else-if="contentTab === 'fix'">
          <!-- 项目信息 + 提交 hash（完整 40 位，word-break 防溢出；悬停复制） -->
          <div class="gp-fix-meta">
            <span class="gp-fix-project">{{ project?.name || target.projectName }}</span>
            <span
              class="gp-fix-hash"
              role="button"
              tabindex="0"
              :title="i18n.copyHash"
              :aria-label="i18n.copyHash"
              @click="copyHash"
              @keydown.enter.prevent="copyHash"
              @keydown.space.prevent="copyHash"
            >{{ copied ? i18n.copied : target.hash }}</span>
            <span
              v-if="target.reason"
              class="gp-fix-reason"
              :title="ruleReasonDesc(target.reason, i18n)"
            >{{ ruleReasonText(target.reason, i18n) }}</span>
            <!-- 该提交的变更规模（文件数 / +插入 / −删除）：修正前先看清这次改动有多大；merge 无此数据 -->
            <span
              v-if="commitStat"
              class="gp-fix-stat"
            >
              <span>{{ tf("commitStatFiles", commitStat.files) }}</span>
              <span class="gp-fix-stat-sep">·</span>
              <span class="gp-fix-stat-add">{{ tf("commitStatInsertions", commitStat.insertions) }}</span>
              <span class="gp-fix-stat-sep">·</span>
              <span class="gp-fix-stat-del">{{ tf("commitStatDeletions", commitStat.deletions) }}</span>
            </span>
            <!-- 具体修改时间（提交者时间，精确到秒）：时间策略「保留原始提交时间」保留的就是这个时刻；作者时间不同才补示 -->
            <span
              v-if="commitTimeText"
              class="gp-fix-time"
              :title="commitTimeTitle"
            >
              <Icon
                icon="mdi:clock-outline"
                height="11"
              />
              <span>{{ tf("ruleFixCommitTime", commitTimeText) }}</span>
              <span
                v-if="authorTimeText"
                class="gp-fix-time-author"
              >· {{ tf("ruleFixAuthorTime", authorTimeText) }}</span>
            </span>
          </div>

          <!-- 原提交信息（完整多行原文；提交日志的 %s 会折叠多行，故 init 时用 %B 重取） -->
          <div class="gp-fix-block">
            <!-- 标签："原提交信息" -->
            <label class="gp-label">{{ i18n.ruleFixOriginal }}</label>
            <pre class="gp-fix-original">{{ fullMessage || target.message }}</pre>
          </div>

          <!-- 新提交信息 -->
          <div class="gp-fix-block">
            <!-- 标签："新提交信息" -->
            <label class="gp-label">{{ i18n.ruleFixNewLabel }}</label>
            <textarea
              v-model="newMessage"
              class="gp-fix-input"
              rows="4"
              :placeholder="i18n.ruleFixNewPlaceholder"
            />
            <!-- 不合规提示（悬停显示该规则的判定说明与改法） -->
            <span
              v-if="validationReason"
              class="gp-fix-invalid"
              :title="ruleReasonDesc(validationReason, i18n)"
            >{{ ruleReasonText(validationReason, i18n) }}</span>
          </div>

          <!-- 该提交修改的文件清单（辅助理解改动范围；行点击可查看差异） -->
          <div class="gp-fix-files">
            <CommitFilesList
              v-if="project"
              :i18n="i18n"
              :project="project"
              :hash="target.hash"
              :heading-text="i18n.commitFilesTitle"
              :list-height="170"
              :auto-open-diff="false"
              @open-diff="openReviewAt"
            />
          </div>

          <!-- 历史重写警告 -->
          <div
            v-if="isHistoryCommit && workingTreeClean"
            class="gp-fix-warning"
          >
            <Icon
              icon="mdi:alert-circle-outline"
              height="12"
            />
            <span>{{ i18n.ruleFixForcePushHint }}</span>
          </div>

          <!-- 可编辑状态提示 -->
          <div
            v-if="!canAmend"
            class="gp-fix-warning"
          >
            <Icon
              icon="mdi:alert-circle-outline"
              height="12"
            />
            <span>{{ amendBlockedReason }}</span>
          </div>

          <!-- 提交时间策略勾选（radio 单选，保存时直接按此执行并持久化） -->
          <div class="gp-fix-block">
            <!-- 标签："提交时间" -->
            <label class="gp-label">{{ i18n.ruleFixDateChoice }}</label>
            <!-- 原提交时间（具体值）：让「保留原始提交时间」有明确的时刻可对照 -->
            <span
              v-if="commitTimeText"
              class="gp-fix-date-original"
            >{{ tf("ruleFixOriginalCommitTime", commitTimeText) }}</span>
            <div class="gp-fix-date-options">
              <!-- 二值 radio（binary 模式：modelValue 直接即选中值，无需 value） -->
              <RadioButton
                class="gp-fix-date-radio"
                binary
                name="gp-fix-date-choice"
                :model-value="preserveDate"
                size="xsmall"
                :label="i18n.ruleFixPreserveDate"
                @update:model-value="onDateChoiceChange(true)"
              />
              <RadioButton
                class="gp-fix-date-radio"
                binary
                name="gp-fix-date-choice"
                :model-value="!preserveDate"
                size="xsmall"
                :label="i18n.ruleFixDefaultDate"
                @update:model-value="onDateChoiceChange(false)"
              />
            </div>
          </div>

          <!-- 历史提交重写耗时提示（仅保存历史提交时显示，明确等待原因；有进度时显示计数 + 进度条） -->
          <div
            v-if="saving && isHistoryCommit"
            class="gp-fix-warning"
          >
            <Icon
              icon="mdi:alert-circle-outline"
              height="12"
            />
            <span>{{ rewriteProgress ? i18n.ruleFixRewritingProgress.replace("{0}", String(rewriteProgress.current)).replace("{1}", String(rewriteProgress.total)) : i18n.ruleFixRewriting }}</span>
            <!-- 重写进度条（细条，宽度随计数实时更新） -->
            <div class="gp-fix-progress">
              <div
                class="gp-fix-progress-bar"
                :style="{ width: `${rewriteProgress ? Math.round(rewriteProgress.current / rewriteProgress.total * 100) : 0}%` }"
              />
            </div>
          </div>

          <!-- AI 生成失败提示 -->
          <div
            v-if="aiError"
            class="gp-fix-warning gp-fix-warning--error"
          >
            <Icon
              icon="mdi:alert-circle-outline"
              height="12"
            />
            <span>{{ aiError }}</span>
          </div>

          <!-- AI 未返回有效格式、已降级启发式修正的提示（非错误，提醒核对内容） -->
          <div
            v-if="aiNote"
            class="gp-fix-warning"
          >
            <Icon
              icon="mdi:information-outline"
              height="12"
            />
            <span>{{ aiNote }}</span>
          </div>
        </template>

        <!-- 同一窗体内的改动审阅页：左侧目录树 + 右侧多文件连续流，只读 -->
        <div
          v-else
          class="gp-review-pane"
        >
          <div
            v-if="reviewLoading"
            class="gp-loading"
          >
            <Loader />
          </div>
          <div
            v-else-if="reviewError"
            class="gp-fix-warning gp-fix-warning--error"
          >
            <Icon
              icon="mdi:alert-circle-outline"
              height="12"
            />
            <span>{{ reviewError }}</span>
          </div>
          <CommitDiffReviewDialog
            v-else-if="project"
            embedded
            :i18n="i18n"
            :project="project"
            :hash="target.hash"
            :files="reviewFiles"
            :focus-file="reviewFocus"
          />
        </div>
      </div>

      <template
        v-if="contentTab === 'fix'"
        #footer
      >
        <div
          class="gp-dialog-footer"
        >
          <!-- 底部提示："AI 生成结果仅供参考" -->
          <span class="gp-fix-hint">{{ i18n.aiAnalyzeFooterHint }}</span>
          <div class="gp-grow" />
          <!-- AI 生成修正 -->
          <button
            class="vp-btn vp-btn--ghost vp-btn--sm"
            :disabled="loading || aiLoading || deepLoading || !project"
            @click="runAiFix"
          >
            <Icon
              :icon="aiLoading ? 'mdi:loading' : 'mdi:auto-fix'"
              height="12"
              :class="{ 'gp-spin': aiLoading }"
            />
            <span>{{ aiLoading ? i18n.ruleFixGenerating : i18n.ruleFixGenerate }}</span>
          </button>
          <!-- AI 深度分析修正（读取该提交完整 diff 理解实际改动后生成） -->
          <button
            class="vp-btn vp-btn--ghost vp-btn--sm"
            :disabled="loading || deepLoading || aiLoading || !project"
            :title="i18n.ruleFixDeepAnalyzeTip"
            @click="runDeepAnalyze"
          >
            <Icon
              :icon="deepLoading ? 'mdi:loading' : 'mdi:text-search'"
              height="12"
              :class="{ 'gp-spin': deepLoading }"
            />
            <span>{{ deepLoading ? i18n.ruleFixDeepAnalyzing : i18n.ruleFixDeepAnalyze }}</span>
          </button>
          <!-- 保存修正 -->
          <button
            class="vp-btn vp-btn--primary vp-btn--sm"
            :disabled="!canAmend || !!validationReason || saving"
            @click="save"
          >
            <Icon
              :icon="saving ? 'mdi:loading' : 'mdi:content-save-outline'"
              height="12"
              :class="{ 'gp-spin': saving }"
            />
            <span>{{ saving ? (isHistoryCommit ? i18n.ruleFixRewriting : i18n.ruleFixSaving) : i18n.ruleFixSave }}</span>
          </button>
        </div>
      </template>
    </Dialog>
  </Teleport>
</template>

<script setup lang="ts">
import type {
  CommitStat,
  CommitFixTarget,
  CommitTimeInfo,
  FileChange,
  GitProject,
} from "../../types"
import { Icon } from "@iconify/vue"
import {
  computed,
  inject,
  onMounted,
  ref,
} from "vue"
import Dialog from "@/components/Dialog.vue"
import Loader from "@/components/Loader.vue"
import RadioButton from "@/components/RadioButton.vue"
import { copyToClipboard } from "@/utils/domUtils"
import { getErrorMessage } from "@/utils/stringUtils"
import { checkCommitRule } from "../../commitRuleChecker"
import { useCommitFixCommon, computeCommitBlockedReason } from "../../composables/useCommitFixCommon"
import { useCommitReviewFiles } from "../../composables/useCommitReviewFiles"
import { useCopyFeedback } from "../../composables/useCopyFeedback"
import { describeAiFallback, fmtTemplate } from "../../utils/i18nFormat"
import { CARD_SERVICES_KEY } from "../../types"

import {
  formatDateTimeSeconds,
  resolveValidPath,
  ruleReasonDesc,
  ruleReasonText,
} from "../../utils"
import CommitFilesList from "./CommitFilesList.vue"
import CommitDiffReviewDialog from "../ListView/CommitDiffReviewDialog.vue"

const props = defineProps<{
  i18n: Record<string, any>
  target: CommitFixTarget
}>()

const emit = defineEmits<{
  close: []
  saved: [projectId: string]
}>()

/** i18n 取值 + {n} 占位替换（降级提示要拼接具体错误，走与列表页同一个 fmtTemplate 真源） */
function tf(key: string, ...args: (string | number)[]): string {
  return fmtTemplate(props.i18n[key] as string, ...args)
}

const services = inject(CARD_SERVICES_KEY)!
const { manager } = services

const project = ref<GitProject | null>(null)
const loading = ref(true)
/** 当前页签：修正提交信息 / 同一窗体里的改动审阅 */
const contentTab = ref<"fix" | "diff">("fix")
/** 改动审阅页的数据（懒加载，仅首次切到该页时取一次） */
const reviewFocus = ref<FileChange | null>(null)
const newMessage = ref(props.target.message)
/** 完整原始提交信息（%B 多行原文；target.message 来自提交日志 %s，多行会被折叠成单行） */
const fullMessage = ref("")
/** 该提交的变更规模（文件数 / 增删行数；merge 或读取失败为 null，不展示该徽章） */
const commitStat = ref<CommitStat | null>(null)
/** 该提交的精确时间（作者时间 / 提交者时间；读取失败为 null，隐藏时间展示） */
const commitTimes = ref<CommitTimeInfo | null>(null)
const aiLoading = ref(false)
/** AI 深度分析中（读取完整 diff 理解实际改动，耗时高于普通生成） */
const deepLoading = ref(false)
const aiError = ref("")
/** AI 未返回有效格式、已降级启发式修正时的提醒（非错误，提醒用户核对） */
const aiNote = ref("")
const saving = ref(false)
/** 历史提交重写进度（{current, total}，null = 尚未开始）；仅历史提交保存时使用 */
const rewriteProgress = ref<{ current: number, total: number } | null>(null)
const headHash = ref("")
const workingTreeClean = ref(false)
/** 仓库是否处于 rebase 中断状态（上次修正失败的残留，此时任何重写都必须阻止） */
const rebaseStuck = ref(false)

/** 提交时间策略 / 规则配置 / Esc 关闭（与批量修正弹窗共用） */
const {
  preserveDate,
  ruleConfig,
  loadCommitFixCommonPrefs,
  onDateChoiceChange,
  // Esc 关闭由共享 Dialog 接管：传 no-op，避免与共享外壳的 window 监听重复派发 close
} = useCommitFixCommon(manager, () => {}, () => false)

const projectPath = computed(() => project.value ? resolveValidPath(project.value) : "")
/** 提交者时间（实际写入/修改时间）的精确展示值：时间策略保留的就是它 */
const commitTimeText = computed(() => formatDateTimeSeconds(commitTimes.value?.committer ?? ""))
/** 作者时间仅在两者不同（amend / rebase 等）时补示，避免把作者时间误当成会被改写的提交时间 */
const authorTimeText = computed(() => {
  const author = formatDateTimeSeconds(commitTimes.value?.author ?? "")
  return author && author !== commitTimeText.value ? author : ""
})
/** 悬停显示提交者时间的 git 原始 ISO 串（保留原始时区与秒以下精度，供核对） */
const commitTimeTitle = computed(() => commitTimes.value?.committer ?? "")
const {
  files: reviewFiles,
  loading: reviewLoading,
  error: reviewError,
  ensure: ensureReviewFiles,
} = useCommitReviewFiles(manager, () => project.value, () => props.target.hash)

/** hash 徽章复制反馈（2s 对勾/「已复制」文案；定时器清理由 composable 承担） */
const {
  copied,
  notifyCopied,
} = useCopyFeedback()

/** 点击 hash 徽章复制完整哈希（git 定位/分享用） */
async function copyHash() {
  const ok = await copyToClipboard(props.target.hash)
  if (ok) notifyCopied()
}

/** 是否历史提交（非 HEAD） */
const isHistoryCommit = computed(() => !!projectPath.value && !!headHash.value && !headHash.value.startsWith(props.target.hash))

/** 是否可执行修正：目标非 merge、项目有效、非 rebase 残留且工作区干净（HEAD 走 amend，历史提交走 rebase） */
const canAmend = computed(() => !props.target.isMerge && !!projectPath.value && !!headHash.value && workingTreeClean.value && !rebaseStuck.value)

/** 当前新提交信息命中规则问题（合规时为 null） */
const validationReason = computed(() => checkCommitRule(newMessage.value, ruleConfig.value))

/** 不可保存时的提示文案（与批量修正弹窗共用判定优先级） */
const amendBlockedReason = computed(() => computeCommitBlockedReason({
  isMerge: !!props.target.isMerge,
  rebaseStuck: rebaseStuck.value,
  headHash: headHash.value,
  workingTreeClean: workingTreeClean.value,
}, props.i18n))

onMounted(() => {
  void init()
})

async function init() {
  try {
    // 恢复提交时间策略与规则配置（持久化偏好；旧数据缺字段时回退默认值）
    await loadCommitFixCommonPrefs()
    const p = await manager.getProjectById(props.target.projectId)
    project.value = p ?? null
    if (!p) return
    const path = resolveValidPath(p)
    const [head, wt, stuck, rawMessage, stat, timeInfo] = await Promise.all([
      manager.getHeadHash(path),
      manager.getWorkingTreeStatus(path),
      manager.isInRebaseState(path),
      manager.getCommitFullMessage(path, props.target.hash).catch(() => ""),
      // 变更规模是辅助信息：读不到（merge / 超时 / 仓库异常）不阻塞修正流程
      manager.getCommitShortStat(path, props.target.hash).catch(() => null),
      // 具体修改时间同样是辅助信息：读取失败返回 null，隐藏时间而不阻塞修正
      manager.getCommitTimeInfo(path, props.target.hash).catch(() => null),
    ])
    headHash.value = head
    workingTreeClean.value = !wt.hasChanges
    rebaseStuck.value = stuck
    commitStat.value = stat
    commitTimes.value = timeInfo
    // 多行提交信息以完整原文覆盖（加载阶段用户未交互，安全）；单行时与 target.message 一致无感知
    if (rawMessage) {
      fullMessage.value = rawMessage
      newMessage.value = rawMessage
    }
  } finally {
    loading.value = false
  }
}

/** 点「改动审阅」页签：切页并准备该提交的文件清单 */
function openReviewTab() {
  if (loading.value || !project.value) return
  contentTab.value = "diff"
  void ensureReviewFiles()
}

/** 点修正信息页里的文件：直接切到同一窗体的审阅页并定位到该文件 */
function openReviewAt(file: FileChange) {
  reviewFocus.value = file
  openReviewTab()
}

/** AI 生成修正建议（失败时提示，可重试） */
async function runAiFix() {
  if (!projectPath.value || aiLoading.value) return
  aiLoading.value = true
  aiError.value = ""
  aiNote.value = ""
  try {
    const result = await manager.generateCommitFix(projectPath.value, props.target.hash, fullMessage.value || props.target.message)
    if (result.message) {
      newMessage.value = result.message
      // 启发式降级说明：按具体原因提示（没配密钥 / 无 diff / 调用失败 / 输出不合规），保持与工作区生成同口径
      if (result.source === "heuristic") aiNote.value = describeAiFallback(result, tf)
    } else {
      aiError.value = props.i18n.ruleFixAiFailed
    }
  } catch (e: unknown) {
    console.error("[gitPush] AI 修正提交信息失败:", e)
    aiError.value = props.i18n.ruleFixAiFailed
  } finally {
    aiLoading.value = false
  }
}

/** AI 深度分析修正：读取该提交完整 diff 理解实际改动，生成贴合改动的提交信息（失败时提示，可重试） */
async function runDeepAnalyze() {
  if (!projectPath.value || deepLoading.value) return
  deepLoading.value = true
  aiError.value = ""
  aiNote.value = ""
  try {
    const result = await manager.deepAnalyzeCommitFix(projectPath.value, props.target.hash, fullMessage.value || props.target.message)
    if (result.message) {
      newMessage.value = result.message
      // 启发式降级说明：与单行生成同口径，明确告知不是 AI 原样产出
      if (result.source === "heuristic") aiNote.value = describeAiFallback(result, tf)
    } else {
      aiError.value = props.i18n.ruleFixDeepAnalyzeFailed
    }
  } catch (e: unknown) {
    console.error("[gitPush] AI 深度分析修正提交信息失败:", e)
    aiError.value = getErrorMessage(e) || props.i18n.ruleFixDeepAnalyzeFailed
  } finally {
    deepLoading.value = false
  }
}

/** 点击保存：校验通过后按已选时间策略直接执行修正（选择框已常驻，无需二次确认） */
function save() {
  if (!canAmend.value || validationReason.value) return
  void performSave(preserveDate.value)
}

/** 执行修正：preserve=true 保留原始提交时间，false 使用当前时间 */
async function performSave(preserve: boolean) {
  if (!canAmend.value || !projectPath.value || validationReason.value) return
  saving.value = true
  rewriteProgress.value = null
  try {
    await manager.rewriteCommitMessage(projectPath.value, props.target.hash, newMessage.value.trim(), preserve, (current, total) => {
      rewriteProgress.value = {
        current,
        total,
      }
    })
    emit("saved", props.target.projectId)
    emit("close")
  } catch (e: unknown) {
    console.error("[gitPush] 修正提交信息失败:", e)
    aiError.value = getErrorMessage(e) || props.i18n.ruleFixSaveFailed
  } finally {
    saving.value = false
    rewriteProgress.value = null
  }
}
</script>

<style lang="scss">
@use "../../styles/CommitFixDialog.scss";
</style>
