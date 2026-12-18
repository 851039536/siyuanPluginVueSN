<!-- 远程差异提交弹窗：展示远程/本地两侧各自独有的提交（可展开文件清单），分叉时提供合并入口 -->
<template>
  <Teleport to="body">
    <div
      class="gp-mask"
      @click.self="onMaskClick"
    >
      <div
        class="gp-dialog rcd-dialog"
        :class="{ 'rcd-dialog--wide': contentTab === 'diff' }"
      >
        <div class="gp-dialog-header">
          <!-- 同一窗体两个页签：远程差异提交 / 改动审阅（不再叠第二层弹窗） -->
          <div
            class="gp-review-tabs"
            role="tablist"
          >
            <button
              type="button"
              role="tab"
              class="gp-review-tab"
              :class="{ 'is-active': contentTab === 'compare' }"
              :aria-selected="contentTab === 'compare'"
              @click="contentTab = 'compare'"
            >
              {{ i18n.remoteCommitsTitle }}
              <span class="rcd-title-remote">{{ remoteLabel }}</span>
            </button>
            <button
              type="button"
              role="tab"
              class="gp-review-tab"
              :class="{ 'is-active': contentTab === 'diff' }"
              :aria-selected="contentTab === 'diff'"
              :disabled="!reviewHash"
              @click="contentTab = 'diff'"
            >
              {{ i18n.diffStreamTitle }}
            </button>
          </div>
          <button
            class="vp-btn vp-btn--ghost vp-btn--xs"
            :disabled="merging"
            @click="onMaskClick"
          >
            <Icon
              icon="mdi:close"
              height="10"
            />
          </button>
        </div>

        <div
          class="gp-dialog-body"
          :class="{ 'rcd-body--review': contentTab === 'diff' }"
        >
          <!-- 同一窗体内的改动审阅页（从某个提交的文件清单下钻进来） -->
          <template v-if="contentTab === 'diff'">
            <div
              v-if="reviewLoading"
              class="gp-loading"
            >
              <Loader />
            </div>
            <div
              v-else-if="reviewError"
              class="rcd-error"
            >
              <Icon
                icon="mdi:alert-circle-outline"
                height="12"
              />
              <span>{{ reviewError }}</span>
            </div>
            <CommitDiffReviewDialog
              v-else-if="project && reviewHash"
              embedded
              :i18n="i18n"
              :project="project"
              :hash="reviewHash"
              :files="reviewFiles"
              :focus-file="reviewFocus"
            />
          </template>

          <template v-else>
          <p class="rcd-hint">{{ i18n.remoteCommitsHint }}</p>

          <div
            v-if="loading"
            class="gp-loading"
          >
            <Loader />
          </div>

          <div
            v-else-if="loadError"
            class="rcd-error"
          >
            <Icon
              icon="mdi:alert-circle-outline"
              height="12"
            />
            <span>{{ loadError }}</span>
            <Button
              variant="ghost"
              size="xsmall"
              dense
              @click="load"
            >
              {{ i18n.remoteCommitsRetry }}
            </Button>
          </div>

          <template v-else-if="info">
            <!-- 数量对比总览：两侧独有提交数 + 比例条 + 关系判定 + 文件级规模。
                 用户最先要回答的是「差多少、要不要合并」，所以放在所有列表之前。 -->
            <section class="rcd-compare">
              <div class="rcd-compare-head">
                <span class="rcd-compare-label">{{ i18n.remoteCommitsBarLabel }}</span>
                <span
                  class="rcd-compare-verdict"
                  :class="`is-${verdict.tone}`"
                >{{ verdict.text }}</span>
              </div>
              <div class="rcd-compare-counts">
                <div class="rcd-compare-cell rcd-compare-cell--remote">
                  <span class="rcd-compare-cell-value">{{ info.remoteTotal }}</span>
                  <span class="rcd-compare-cell-label">{{ i18n.remoteCommitsBehind }}</span>
                </div>
                <div class="rcd-compare-cell rcd-compare-cell--local">
                  <span class="rcd-compare-cell-value">{{ info.localTotal }}</span>
                  <span class="rcd-compare-cell-label">{{ i18n.remoteCommitsAhead }}</span>
                </div>
              </div>
              <!-- 比例条：flex-grow 用真实计数，0 的一侧不渲染（避免出现空段） -->
              <div
                v-if="info.remoteTotal + info.localTotal > 0"
                class="rcd-bar"
                role="img"
                :aria-label="verdict.text"
              >
                <span
                  v-if="info.remoteTotal"
                  class="rcd-bar-seg rcd-bar-seg--remote"
                  :style="{ flexGrow: info.remoteTotal }"
                />
                <span
                  v-if="info.localTotal"
                  class="rcd-bar-seg rcd-bar-seg--local"
                  :style="{ flexGrow: info.localTotal }"
                />
              </div>
              <p
                v-if="hasFileCompare"
                class="rcd-compare-files"
              >
                <span>{{ fileSummaryText }}</span>
                <span
                  v-if="info.overlaps.length"
                  class="rcd-compare-overlap"
                >{{ fmtTemplate(i18n.remoteCommitsOverlapSummary, info.overlaps.length) }}</span>
              </p>
              <p
                v-else-if="compareNote"
                class="rcd-compare-note"
              >{{ compareNote }}</p>
            </section>

            <!-- 优化建议：纯规则映射（拉取/推送/合并/冲突风险/无共同祖先），不联网、不调 AI -->
            <section
              v-if="advice.length"
              class="rcd-advice"
            >
              <div class="rcd-advice-title">
                <Icon
                  icon="mdi:lightbulb-outline"
                  height="12"
                />
                <span>{{ i18n.remoteCommitsAdviceTitle }}</span>
              </div>
              <ul class="rcd-advice-list">
                <li
                  v-for="item in advice"
                  :key="item.id"
                  class="rcd-advice-item"
                  :class="`is-${item.tone}`"
                >
                  <Icon
                    :icon="adviceIcon(item.tone)"
                    height="12"
                    class="rcd-advice-icon"
                  />
                  <div class="rcd-advice-body">
                    <span class="rcd-advice-head">{{ adviceTitle(item) }}</span>
                    <p
                      v-if="adviceHint(item)"
                      class="rcd-advice-hint"
                    >{{ adviceHint(item) }}</p>
                  </div>
                </li>
              </ul>
            </section>

            <p
              v-if="!info.remoteRef"
              class="rcd-note"
            >{{ i18n.remoteCommitsNoRemoteRef }}</p>

            <!-- 差异文件：按 merge-base 归到「双方都改 / 仅远程 / 仅本地」三组，
                 直接回答「具体哪里有差异」；文件多时折叠 + 分组限量渲染。 -->
            <section
              v-if="fileGroups.length"
              class="rcd-filepanel"
            >
              <div
                class="rcd-filepanel-head"
                role="button"
                tabindex="0"
                :aria-expanded="filesOpen"
                @click="filesOpen = !filesOpen"
                @keydown.enter.prevent="filesOpen = !filesOpen"
                @keydown.space.prevent="filesOpen = !filesOpen"
              >
                <Icon
                  icon="mdi:chevron-right"
                  height="12"
                  class="rcd-filepanel-chev"
                  :class="{ 'is-open': filesOpen }"
                />
                <span class="rcd-filepanel-title">{{ i18n.remoteCommitsDiffFiles }}</span>
                <span class="rcd-count">{{ fmtTemplate(i18n.remoteCommitsDiffFilesCount, totalFileCount) }}</span>
              </div>
              <div
                v-if="filesOpen"
                class="rcd-filepanel-body"
              >
                <div
                  v-for="group in fileGroups"
                  :key="group.kind"
                  class="rcd-filegroup"
                >
                  <div class="rcd-filegroup-head">
                    <Icon
                      :icon="group.icon"
                      height="11"
                    />
                    <span>{{ i18n[group.titleKey] }}</span>
                    <span class="rcd-count">{{ group.files.length }}</span>
                  </div>
                  <div class="rcd-filelist">
                    <div
                      v-for="file in visibleFiles(group)"
                      :key="file.path"
                      class="rcd-file-row"
                      :title="file.path"
                    >
                      <span class="rcd-file-path">{{ file.path }}</span>
                      <span
                        v-if="file.binary"
                        class="rcd-file-stat"
                      >{{ i18n.remoteCommitsFileBinary }}</span>
                      <template v-else>
                        <span
                          v-if="file.remoteAdd !== undefined"
                          class="rcd-file-stat rcd-file-stat--remote"
                        >{{ fmtTemplate(i18n.remoteCommitsFileRemoteStat, file.remoteAdd, file.remoteDel ?? 0) }}</span>
                        <span
                          v-if="file.localAdd !== undefined"
                          class="rcd-file-stat rcd-file-stat--local"
                        >{{ fmtTemplate(i18n.remoteCommitsFileLocalStat, file.localAdd, file.localDel ?? 0) }}</span>
                      </template>
                    </div>
                  </div>
                  <Button
                    v-if="group.files.length > FILE_RENDER_CAP"
                    variant="ghost"
                    size="xsmall"
                    dense
                    class="rcd-file-more"
                    @click="toggleGroup(group.kind)"
                  >
                    {{ expandedGroups[group.kind]
                      ? i18n.remoteCommitsFilesLess
                      : fmtTemplate(i18n.remoteCommitsFilesMore, group.files.length) }}
                  </Button>
                </div>
              </div>
            </section>

            <!-- 左右并排对照：远程列 / 本地列按新→旧逐行对齐；某侧没有第 N 条时留虚线空位，
                 让「谁多谁少、差在哪一行」一眼可见（两侧 hash 属差集，行号仅用于对齐）。 -->
            <section
              v-if="info.remoteOnly.length || info.localOnly.length"
              class="rcd-cl"
            >
              <div class="rcd-cl-head">
                <div class="rcd-cl-title rcd-cl-title--remote">
                  <Icon
                    icon="mdi:arrow-down"
                    height="11"
                  />
                  <span>{{ i18n.remoteCommitsRemoteSection }}</span>
                  <span class="rcd-count">{{ info.remoteTotal }}</span>
                </div>
                <div class="rcd-cl-title rcd-cl-title--local">
                  <Icon
                    icon="mdi:arrow-up"
                    height="11"
                  />
                  <span>{{ i18n.remoteCommitsLocalSection }}</span>
                  <span class="rcd-count">{{ info.localTotal }}</span>
                </div>
              </div>
              <p class="rcd-cl-hint">{{ i18n.remoteCommitsAlignHint }}</p>
              <p class="rcd-cl-hint">{{ fmtTemplate(i18n.remoteCommitsMatchSummary, matchedCount, unmatchedCount) }}</p>
              <p
                v-if="info.contentCompareDone"
                class="rcd-cl-hint"
              >{{ fmtTemplate(i18n.remoteCommitsContentSummary, contentSameCount) }}</p>
              <div class="rcd-cl-body">
                <div
                  v-for="(row, index) in pairedRows"
                  :key="index"
                  class="rcd-cl-item"
                  :class="{
                    'rcd-cl-item--unmatched': !row.matched,
                    'rcd-cl-item--content-diff': contentStateFor(row) === 'different',
                  }"
                >
                  <div class="rcd-cl-row">
                    <RemoteCommitCell
                      v-if="row.remote"
                      :i18n="i18n"
                      :entry="row.remote"
                      :matched="row.matched"
                      :content-state="contentStateFor(row)"
                      side="remote"
                      :expanded="isCellExpanded(row, 'remote')"
                      @toggle="toggleExpand"
                    />
                    <div
                      v-else
                      class="rcd-cl-empty"
                      aria-hidden="true"
                    />
                    <RemoteCommitCell
                      v-if="row.local"
                      :i18n="i18n"
                      :entry="row.local"
                      :matched="row.matched"
                      :content-state="contentStateFor(row)"
                      side="local"
                      :expanded="isCellExpanded(row, 'local')"
                      @toggle="toggleExpand"
                    />
                    <div
                      v-else
                      class="rcd-cl-empty"
                      aria-hidden="true"
                    />
                  </div>
                  <!-- 展开的文件清单横跨两列：它属于当前行，不打断左右配对 -->
                  <CommitFilesList
                    v-if="rowHasExpandedEntry(row)"
                    class="rcd-files"
                    :i18n="i18n"
                    :project="project"
                    :hash="expandedHash"
                    :heading-text="i18n.commitFilesTitle"
                    :list-height="180"
                    :auto-open-diff="false"
                    @open-diff="openCommitReview"
                  />
                </div>
              </div>
              <div
                v-if="info.remoteTotal > info.remoteOnly.length || info.localTotal > info.localOnly.length"
                class="rcd-cl-more"
              >
                <p v-if="info.remoteTotal > info.remoteOnly.length">
                  {{ fmtTemplate(i18n.remoteCommitsMore, info.remoteOnly.length, info.remoteTotal) }}
                </p>
                <p v-else />
                <p v-if="info.localTotal > info.localOnly.length">
                  {{ fmtTemplate(i18n.remoteCommitsMore, info.localOnly.length, info.localTotal) }}
                </p>
              </div>
            </section>

            <div
              v-if="!info.remoteOnly.length && !info.localOnly.length"
              class="rcd-empty"
            >{{ i18n.remoteCommitsEmpty }}</div>
          </template>
          </template>
        </div>

        <!-- 分叉才有合并入口：仅一侧有提交时快进拉取/推送即可，不需要 merge 提交 -->
        <div
          v-if="canMerge && contentTab !== 'diff'"
          class="gp-dialog-footer rcd-footer"
        >
          <p class="rcd-merge-hint">{{ i18n.mergeRemoteHint }}</p>
          <div class="rcd-merge-actions">
            <span
              v-if="mergeError"
              class="rcd-merge-error"
              :title="mergeError"
            >{{ mergeError }}</span>
            <Button
              v-if="mergeArmed"
              variant="ghost"
              size="xsmall"
              :disabled="merging"
              @click="mergeArmed = false"
            >
              {{ i18n.cancel }}
            </Button>
            <Button
              :variant="mergeArmed ? 'danger' : 'primary'"
              size="xsmall"
              :loading="merging"
              :disabled="merging"
              @click="handleMergeClick"
            >
              {{ mergeArmed ? i18n.mergeRemoteArmed : i18n.mergeRemoteBtn }}
            </Button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
// 「远程差异提交」弹窗：只读明细（远程/本地两侧）+ 分叉时的合并入口。
// 数据来自本地 refs/remotes（不联网）；合并走 manager.mergeRemoteIntoCurrent（写锁 + merge --no-ff）。
import type {
  DivergedCommitEntry,
  DivergedCommitsInfo,
  DivergedFileChange,
  FileChange,
  GitProject,
  PlatformKey,
} from "../../types"
import type { DivergedCommitPairRow, RemoteDiffAdvice } from "../../utils"
import { Icon } from "@iconify/vue"
import { computed, inject, onMounted, ref } from "vue"
import Button from "@/components/Button.vue"
import Loader from "@/components/Loader.vue"
import { getErrorMessage } from "@/utils/stringUtils"
import { useDialogClose } from "../../composables/useDialogClose"
import { useCommitReviewFiles } from "../../composables/useCommitReviewFiles"
import { CARD_SERVICES_KEY } from "../../types"
import {
  buildRemoteDiffAdvice,
  pairDivergedCommits,
  platformLabel,
} from "../../utils"
import { fmtTemplate } from "../../utils/i18nFormat"
import CommitFilesList from "./CommitFilesList.vue"
import CommitDiffReviewDialog from "../ListView/CommitDiffReviewDialog.vue"
import RemoteCommitCell from "./RemoteCommitCell.vue"

const props = defineProps<{
  i18n: Record<string, any>
  project: GitProject
  /** 目标平台（决定读哪个远程的跟踪分支） */
  remoteKey: PlatformKey
}>()

const emit = defineEmits<{
  close: []
  /** 合并结束（成功或产生冲突）；父层负责刷新卡片状态并关闭弹窗 */
  merged: [payload: { conflicted: boolean }]
}>()

const services = inject(CARD_SERVICES_KEY)!
const { manager } = services

const info = ref<DivergedCommitsInfo | null>(null)
const loading = ref(true)
/** 当前页签：远程差异列表 / 同一窗体里的改动审阅下钻页 */
const contentTab = ref<"compare" | "diff">("compare")
/** 审阅页的对象（从展开提交的文件清单点入）；空串 = 尚未选过任何提交 */
const reviewHash = ref("")
const reviewFocus = ref<FileChange | null>(null)
const {
  files: reviewFiles,
  loading: reviewLoading,
  error: reviewError,
  ensure: ensureReviewFiles,
} = useCommitReviewFiles(manager, () => props.project, () => reviewHash.value)
/** 读取失败（路径失效 / git 报错）；与「确实没有差异」区分开 */
const loadError = ref("")
/** 当前展开文件清单的提交 hash（空串 = 全部收起；同时只展开一条，避免叠出一屏文件列表） */
const expandedHash = ref("")
const merging = ref(false)
/** 合并二次确认（第一次点击只改按钮文案，第二次才执行） */
const mergeArmed = ref(false)
const mergeError = ref("")

const remoteLabel = computed(() => platformLabel(props.remoteKey))

/** 两侧都有独有提交 = 已分叉：此时快进拉取/推送都不可行，才需要「合并远程提交」 */
const canMerge = computed(() => {
  const data = info.value
  return !loading.value && !loadError.value && !!data
    && data.remoteTotal > 0 && data.localTotal > 0
})

/**
 * 并排对照的一行：按提交信息（标题）配对，而不是按行号。
 *
 * ID 会变：rebase / cherry-pick / amend 之后同一条改动换了 hash，标题通常保留；
 * 因此「信息一致」才是可用的对应线索。没有对应上的行只有单侧提交（真正的差异）。
 */
type CompareRow = DivergedCommitPairRow

const pairedRows = computed<CompareRow[]>(() => {
  const data = info.value
  if (!data) return []
  return pairDivergedCommits(data.remoteOnly, data.localOnly)
})

/** 两侧信息匹配上的行数 / 只有单侧的行数（用于表格上方的口径说明） */
const matchedCount = computed(() => pairedRows.value.filter((row) => row.matched).length)
const unmatchedCount = computed(() => pairedRows.value.filter((row) => !row.matched).length)

/**
 * patch-id 内容比对结论（三态）。
 *
 * 只有两侧都明确比对过（contentEquivalent 为 true/false）才下结论：
 * 任一侧是 undefined（超出比对窗口/命令失败）就保持未知，不把「没比对」说成「内容不同」。
 */
function contentStateFor(row: CompareRow): "same" | "different" | "unknown" {
  const data = info.value
  if (!data?.contentCompareDone || !row.matched) return "unknown"
  const remoteEquivalent = row.remote?.contentEquivalent
  const localEquivalent = row.local?.contentEquivalent
  if (remoteEquivalent === undefined || localEquivalent === undefined) return "unknown"
  if (remoteEquivalent && localEquivalent) return "same"
  if (!remoteEquivalent && !localEquivalent) return "different"
  return "unknown"
}

/** 改动内容等价的行数（标题相同且 patch-id 一致；用于上方汇总） */
const contentSameCount = computed(() =>
  pairedRows.value.filter((row) => contentStateFor(row) === "same").length,
)

/** 当前展开文件清单的提交（两侧互斥，先远程后本地） */
const expandedEntry = computed<DivergedCommitEntry | null>(() => {
  const data = info.value
  const hash = expandedHash.value
  if (!data || !hash) return null
  return data.remoteOnly.find((entry) => entry.hash === hash)
    ?? data.localOnly.find((entry) => entry.hash === hash)
    ?? null
})

/** 单元格是否处于展开态（父层统一裁决，左右两列都不会出现多个展开面板） */
function isCellExpanded(row: CompareRow, side: "remote" | "local"): boolean {
  const entry = side === "remote" ? row.remote : row.local
  return !!entry && entry.hash === expandedHash.value
}

/** 文件清单只挂在「当前展开提交所在的那一行」下，避免每一行都判定一次 */
function rowHasExpandedEntry(row: CompareRow): boolean {
  const entry = expandedEntry.value
  return !!entry && (row.remote?.hash === entry.hash || row.local?.hash === entry.hash)
}

/** 建议的 tone → 图标（文案与占位由 i18n / 纯函数共同决定） */
const ADVICE_ICONS: Record<RemoteDiffAdvice["tone"], string> = {
  ok: "mdi:check-circle-outline",
  info: "mdi:information-outline",
  warn: "mdi:alert-outline",
  danger: "mdi:alert-octagon-outline",
}

function adviceIcon(tone: RemoteDiffAdvice["tone"]): string {
  return ADVICE_ICONS[tone]
}

/** 文件分组：双方重叠优先（风险最高），其次远程、本地 */
interface RcdFileGroup {
  kind: "overlap" | "remote" | "local"
  files: DivergedFileChange[]
  titleKey: string
  icon: string
}

/** 每组默认渲染的文件行数；超出由「展开全部」按需铺开，避免几百行一次进 DOM */
const FILE_RENDER_CAP = 20
/** 文件总数不超过该值时文件面板默认展开（否则先给数量，用户主动点开） */
const FILE_AUTO_OPEN_LIMIT = 30

/** 当前差异下的处理建议（空数组 = 整窗错误或无数据，由上方状态承接） */
const advice = computed<RemoteDiffAdvice[]>(() => info.value ? buildRemoteDiffAdvice(info.value) : [])

/** 关系判定：与卡片徽章同一口径（remoteTotal = behind，localTotal = ahead） */
const verdict = computed<{ text: string, tone: RemoteDiffAdvice["tone"] }>(() => {
  const data = info.value
  if (!data) return { text: "", tone: "info" }
  // 没有远程 ref 时，关系判定退化为「下一步」提示，不再谎称“已同步”
  if (!data.remoteRef) return { text: props.i18n.remoteCommitsVerdictNoRemoteRef, tone: "info" }
  if (data.remoteTotal === 0 && data.localTotal === 0) {
    return { text: props.i18n.remoteCommitsVerdictSynced, tone: "ok" }
  }
  if (data.localTotal === 0) {
    return { text: fmtTemplate(props.i18n.remoteCommitsVerdictBehind, data.remoteTotal), tone: "warn" }
  }
  if (data.remoteTotal === 0) {
    return { text: fmtTemplate(props.i18n.remoteCommitsVerdictAhead, data.localTotal), tone: "info" }
  }
  return {
    text: fmtTemplate(props.i18n.remoteCommitsVerdictDiverged, data.localTotal, data.remoteTotal),
    tone: "danger",
  }
})

/** 是否具备文件级归因（无远程 ref / 无共同祖先 / 对比失败时为 false，显示降级说明） */
const hasFileCompare = computed(() => {
  const data = info.value
  return !!data && !!data.remoteRef && !data.noCommonBase && !data.compareError
})

/** 文件级对比不可用时的说明（空串 = 不做说明） */
const compareNote = computed(() => {
  const data = info.value
  if (!data || !data.remoteRef) return ""
  if (data.noCommonBase) return props.i18n.remoteCommitsNoCommonBase
  if (data.compareError) {
    return fmtTemplate(props.i18n.remoteCommitsCompareUnavailable, data.compareError)
  }
  return ""
})

/** 两侧文件规模汇总（含重叠文件；没有归因数据时显示 0，与 hasFileCompare 的判定配套） */
const fileSummaryText = computed(() => {
  const data = info.value
  if (!data) return ""
  return fmtTemplate(
    props.i18n.remoteCommitsFileSummary,
    data.remoteDiffStat?.files ?? 0,
    data.remoteDiffStat?.add ?? 0,
    data.remoteDiffStat?.del ?? 0,
    data.localDiffStat?.files ?? 0,
    data.localDiffStat?.add ?? 0,
    data.localDiffStat?.del ?? 0,
  )
})

const fileGroups = computed<RcdFileGroup[]>(() => {
  const data = info.value
  if (!data) return []
  const groups: RcdFileGroup[] = [
    {
      kind: "overlap",
      files: data.overlaps,
      titleKey: "remoteCommitsGroupOverlap",
      icon: "mdi:alert-circle-outline",
    },
    {
      kind: "remote",
      files: data.remoteChanges,
      titleKey: "remoteCommitsGroupRemoteOnly",
      icon: "mdi:arrow-down",
    },
    {
      kind: "local",
      files: data.localChanges,
      titleKey: "remoteCommitsGroupLocalOnly",
      icon: "mdi:arrow-up",
    },
  ]
  return groups.filter((group) => group.files.length > 0)
})

const totalFileCount = computed(() =>
  fileGroups.value.reduce((sum, group) => sum + group.files.length, 0),
)

/** 文件面板是否展开（加载完成后按文件数量决定默认值） */
const filesOpen = ref(true)
/** 各分组是否已「展开全部」（key = kind） */
const expandedGroups = ref<Record<string, boolean>>({})

function visibleFiles(group: RcdFileGroup): DivergedFileChange[] {
  return expandedGroups.value[group.kind]
    ? group.files
    : group.files.slice(0, FILE_RENDER_CAP)
}

function toggleGroup(kind: string) {
  expandedGroups.value = { ...expandedGroups.value, [kind]: !expandedGroups.value[kind] }
}

/** 建议主标题：mergeRisk / truncated 的标题也带 {0} 占位，必须与 hint 用同一组 values */
function adviceTitle(item: RemoteDiffAdvice): string {
  const template = props.i18n[item.titleKey]
  return typeof template === "string" ? fmtTemplate(template, ...item.values) : ""
}

/** 建议标题下的说明：模板占位按纯函数给的 values 逐个替换 */
function adviceHint(item: RemoteDiffAdvice): string {
  const template = props.i18n[item.hintKey]
  return typeof template === "string" ? fmtTemplate(template, ...item.values) : ""
}

async function load() {
  loading.value = true
  loadError.value = ""
  try {
    info.value = await manager.getDivergedCommits(props.project.id, props.remoteKey)
    if (info.value.error) loadError.value = info.value.error
    // 文件不多或已存在冲突风险时默认展开（风险必须第一眼看到）；大差异先给数量，避免一屏文件把提交列表挤走
    filesOpen.value = totalFileCount.value <= FILE_AUTO_OPEN_LIMIT || info.value.overlaps.length > 0
  } catch (e: unknown) {
    loadError.value = fmtTemplate(
      props.i18n.remoteCommitsLoadFailed,
      getErrorMessage(e) || String(e),
    )
  } finally {
    loading.value = false
  }
}

function toggleExpand(hash: string) {
  expandedHash.value = expandedHash.value === hash ? "" : hash
}

/** 点当前展开提交的文件：在同一窗体切到只读审阅页并定位到该文件 */
function openCommitReview(file: FileChange) {
  const hash = expandedHash.value
  if (!hash) return
  if (reviewHash.value !== hash) {
    reviewHash.value = hash
  }
  reviewFocus.value = file
  contentTab.value = "diff"
  void ensureReviewFiles()
}

function handleMergeClick() {
  if (merging.value) return
  if (!mergeArmed.value) {
    mergeArmed.value = true
    return
  }
  void doMerge()
}

async function doMerge() {
  merging.value = true
  mergeError.value = ""
  try {
    // 锁定弹窗加载时的 ref sha：期间若有后台 fetch 更新了跟踪引用，合并会被中止，
    // 避免把「明细里没看到的提交」合进来（详见 RemoteOps.mergeRemoteIntoCurrent）。
    const result = await manager.mergeRemoteIntoCurrent(props.project.id, props.remoteKey, {
      expectedRemoteSha: info.value?.remoteSha,
    })
    if (result.ok || result.conflicts) {
      emit("merged", { conflicted: !!result.conflicts })
      return
    }
    mergeError.value = result.stderr || props.i18n.mergeRemoteFailed
  } catch (e: unknown) {
    mergeError.value = `${props.i18n.mergeRemoteFailed}：${getErrorMessage(e) || String(e)}`
  } finally {
    merging.value = false
  }
}

// Esc / 遮罩关闭；合并进行中忽略关闭请求（写操作在途，关掉会让用户以为被取消）
const { onMaskClick } = useDialogClose({
  onClose: () => emit("close"),
  busy: merging,
  lockBodyScroll: true,
})

onMounted(load)
</script>

<style lang="scss">
@use "../../styles/RemoteCommitsDialog.scss";
@use "../../styles/index.scss";
</style>
