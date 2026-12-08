<!-- gitPush 仓库清理：敏感信息扫描区块（历史新增行的密钥/口令/敏感文件，结果只驻留内存） -->
<template>
  <section class="grcp-secrets">
    <!-- 标题 + 帮助 + 扫描范围/主操作 -->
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
        >{{ findings.length }}</span>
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
          variant="ghost"
          size="xsmall"
          dense
          icon="magnify"
          :disabled="busy"
          @click="emit('run', scope)"
        >{{ result ? i18n.repoCleanSecretRerun : i18n.repoCleanSecretRun }}</Button>
        <!-- 手动复核远程：autoPrune 关闭时才有意义（开启时主扫描按钮已先 fetch --prune） -->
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
          v-else-if="scanning"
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

    <!-- 远端校验失败：不阻断离线扫描，但必须让用户知道「远程状态未知」 -->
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

    <!-- 扫描中：阶段文案 + 进度条 -->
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

    <!-- 扫描失败 -->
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

    <template v-if="!scanning">
      <!-- 结果口径提示（截断/上限/范围不一致/清理后待复查） -->
      <div
        v-if="result && result.limitReached"
        class="grcp-secrets-warning grcp-secrets-warning--danger"
      >
        <Icon
          icon="mdi:alert-circle-outline"
          height="12"
        />
        <span>{{ fmt(i18n.repoCleanSecretLimit, result.findings.length) }}</span>
      </div>
      <div
        v-if="result && result.truncated"
        class="grcp-secrets-warning"
      >
        <Icon
          icon="mdi:alert-circle-outline"
          height="12"
        />
        <span>{{ fmt(i18n.repoCleanSecretTruncated, result.scannedCommits) }}</span>
      </div>
      <div
        v-if="result && (result.skippedLongLines ?? 0) > 0"
        class="grcp-secrets-warning"
      >
        <Icon
          icon="mdi:alert-circle-outline"
          height="12"
        />
        <span>{{ fmt(i18n.repoCleanSecretSkippedLong, result.skippedLongLines ?? 0) }}</span>
      </div>
      <div
        v-if="result && (result.skippedBinaryFiles ?? 0) > 0"
        class="grcp-secrets-warning"
      >
        <Icon
          icon="mdi:alert-circle-outline"
          height="12"
        />
        <span>{{ fmt(i18n.repoCleanSecretSkippedBinary, result.skippedBinaryFiles ?? 0) }}</span>
      </div>
      <div
        v-if="result && (result.skippedLargeFiles ?? 0) > 0"
        class="grcp-secrets-warning grcp-secrets-warning--danger"
      >
        <Icon
          icon="mdi:alert-circle-outline"
          height="12"
        />
        <span>{{ fmt(i18n.repoCleanSecretSkippedLarge, result.skippedLargeFiles ?? 0) }}</span>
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
        v-if="staleAfterClean"
        class="grcp-secrets-note"
      >
        <Icon
          icon="mdi:history"
          height="12"
        />
        <span>{{ i18n.repoCleanSecretRescanAfterClean }}</span>
      </div>

      <!-- 未扫描引导 -->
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

      <!-- 空仓库 / 无命中 -->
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
        v-else-if="result && result.findings.length === 0"
        class="grcp-secrets-empty"
      >
        <Icon
          icon="mdi:check-circle-outline"
          height="16"
        />
        <span>{{ i18n.repoCleanSecretNone }}</span>
      </div>

      <!-- 命中列表 -->
      <template v-else-if="result">
        <!-- 严重度切换（GitHub secret scanning 的筛选条同款思路）：只影响当前展示，不改变扫描结果 -->
        <div
          v-if="findings.length > 0"
          class="grcp-secret-filters"
          role="group"
          :aria-label="i18n.repoCleanSecretFilterLabel"
        >
          <button
            v-for="tab in filterTabs"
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
          <!-- 严重度口径：三档由规则决定，不是主观分级；点开看每档实际覆盖，顺带解释「测试路径降一档」 -->
          <HelpPopover
            :i18n="i18n"
            :title="i18n.repoCleanSecretSeverityTitle"
            :items="severityHelpItems"
            placement="down"
          />
        </div>

        <!-- 标签释义：徽章含义只藏在悬停 title 里没人会发现，直接在列表上方给出两种状态的含义，
             并让「无标记」也有一个可指认的对照形状（虚线空徽章） -->
        <div
          v-if="findings.length > 0"
          class="grcp-secret-legend"
        >
          <span class="grcp-secret-legend-item">
            <span
              class="grcp-secret-head-flag grcp-secret-legend-swatch"
              :title="i18n.repoCleanSecretInHeadTip"
            >{{ i18n.repoCleanSecretInHead }}</span>
            <span class="grcp-secret-legend-text">{{ i18n.repoCleanSecretLegendInHead }}</span>
          </span>
          <span class="grcp-secret-legend-item">
            <span class="grcp-secret-legend-plain">{{ i18n.repoCleanLegendNoFlag }}</span>
            <span class="grcp-secret-legend-text">{{ i18n.repoCleanSecretLegendClean }}</span>
          </span>
        </div>

        <!-- 全部被忽略：给回退入口，避免用户以为「扫描没结果」 -->
        <div
          v-if="findings.length === 0"
          class="grcp-secrets-empty"
        >
          <Icon
            icon="mdi:eye-off"
            height="16"
          />
          <span>{{ fmt(i18n.repoCleanSecretIgnoredCount, ignoredCount) }}</span>
          <Button
            variant="ghost"
            size="xsmall"
            dense
            icon="eye"
            @click="emit('unignoreAll')"
          >{{ fmt(i18n.repoCleanSecretUnignoreAll, ignoredCount) }}</Button>
        </div>
        <!-- 当前筛选无命中 -->
        <div
          v-else-if="filteredFindings.length === 0"
          class="grcp-secrets-empty"
        >
          <Icon
            icon="mdi:filter-variant"
            height="16"
          />
          <span>{{ i18n.repoCleanSecretFilterEmpty }}</span>
        </div>
        <div
          v-else
          class="grcp-secret-list"
        >
          <div
            v-for="finding in filteredFindings"
            :key="finding.id"
            class="grcp-secret-item"
            :class="{ 'is-expanded': expandedId === finding.id }"
            @click="toggleExpanded(finding.id)"
          >
            <div class="grcp-secret-main">
              <!-- 勾选加入计划：只有可自动处理的命中能选；不可处理的给出原因 -->
              <span
                class="grcp-secret-check"
                :title="canClean(finding) ? i18n.repoCleanSecretSelectTip : i18n.repoCleanSecretManualTip"
                @click.stop
              >
                <Checkbox
                  binary
                  size="xsmall"
                  :model-value="selected.has(finding.id)"
                  :disabled="!canClean(finding)"
                  :aria-label="i18n.repoCleanSecretSelectRow"
                  @update:model-value="toggleSelected(finding.id)"
                />
              </span>
              <Tag
                :variant="severityVariant(finding.severity)"
                size="xsmall"
                :title="severityText(finding.severity)"
              >{{ severityLabel(finding.severity) }}</Tag>
              <!-- 分类放 title：规则名已经足够识别，分类只做补充信息 -->
              <span
                class="grcp-secret-rule"
                :title="categoryLabel(finding.category)"
              >{{ ruleLabel(finding) }}</span>
              <span
                class="grcp-secret-value"
                :title="i18n.repoCleanSecretPrivacy"
              >{{ finding.masked }}</span>
              <span class="grcp-secret-count">{{ occurrencesText(finding) }}</span>
              <span
                v-if="finding.inHead"
                class="grcp-secret-head-flag"
                :title="i18n.repoCleanSecretInHeadTip"
              >{{ i18n.repoCleanSecretInHead }}</span>
              <span class="grcp-secret-actions">
                <span :title="canClean(finding) ? '' : i18n.repoCleanSecretManualTip">
                  <Button
                    variant="ghost"
                    size="xsmall"
                    dense
                    icon="databaseRemoveOutline"
                    :disabled="!canClean(finding)"
                    @click.stop="emit('addFinding', finding)"
                  >{{ canClean(finding) ? i18n.repoCleanSecretAddOne : i18n.repoCleanSecretManual }}</Button>
                </span>
                <Button
                  variant="ghost"
                  size="xsmall"
                  dense
                  icon="eyeOff"
                  @click.stop="emit('ignore', finding.id)"
                >{{ i18n.repoCleanSecretIgnore }}</Button>
              </span>
            </div>
            <div class="grcp-secret-meta">
              <span
                class="grcp-secret-path"
                :title="pathText(finding)"
              >{{ pathText(finding) }}</span>
              <span
                class="grcp-secret-commit"
                role="button"
                tabindex="0"
                :title="`${finding.commit}\n${i18n.repoCleanSecretCopyCommit}`"
                :aria-label="i18n.repoCleanSecretCopyCommit"
                @click.stop="copyText(`commit:${finding.id}`, finding.commit)"
                @keydown.enter.prevent="copyText(`commit:${finding.id}`, finding.commit)"
                @keydown.space.prevent="copyText(`commit:${finding.id}`, finding.commit)"
              >{{ copiedKey === `commit:${finding.id}` ? i18n.repoCleanSecretCopied : shortCommit(finding.commit) }}</span>
              <span
                class="grcp-secret-time"
                :title="formatDateTime(finding.committedAt)"
              >{{ formatDate(finding.committedAt) }}</span>
              <!-- 展开指示：点击整行看命中行上下文/提交/其它位置 -->
              <span
                class="grcp-secret-expand"
                :title="expandedId === finding.id ? i18n.repoCleanSecretCollapse : i18n.repoCleanSecretExpand"
              >
                <Icon
                  :icon="expandedId === finding.id ? 'mdi:chevron-up' : 'mdi:chevron-down'"
                  height="12"
                />
              </span>
            </div>

            <!-- 点开展详情：行内容已把命中值替换为脱敏值，完整密钥不进 DOM -->
            <div
              v-if="expandedId === finding.id"
              class="grcp-secret-detail"
              @click.stop
            >
              <div class="grcp-secret-detail-row">
                <span class="grcp-secret-detail-label">{{ i18n.repoCleanSecretDetailContext }}</span>
                <code
                  v-if="finding.context"
                  class="grcp-secret-context"
                >{{ finding.context }}</code>
                <span
                  v-else
                  class="grcp-secret-detail-muted"
                >{{ i18n.repoCleanSecretDetailNoContext }}</span>
                <Button
                  v-if="finding.context"
                  variant="ghost"
                  size="xsmall"
                  dense
                  :icon="copiedKey === `context:${finding.id}` ? 'check' : 'contentCopy'"
                  :title="i18n.repoCleanSecretCopyContext"
                  @click.stop="copyText(`context:${finding.id}`, finding.context)"
                />
              </div>
              <div class="grcp-secret-detail-row">
                <span class="grcp-secret-detail-label">{{ i18n.repoCleanSecretDetailPath }}</span>
                <code class="grcp-secret-detail-mono">{{ pathText(finding) }}</code>
                <Button
                  variant="ghost"
                  size="xsmall"
                  dense
                  :icon="copiedKey === `path:${finding.id}` ? 'check' : 'contentCopy'"
                  :title="i18n.repoCleanSecretCopyPath"
                  @click.stop="copyText(`path:${finding.id}`, pathText(finding))"
                />
              </div>
              <div class="grcp-secret-detail-row">
                <span class="grcp-secret-detail-label">{{ i18n.repoCleanSecretDetailCommit }}</span>
                <code class="grcp-secret-detail-mono">{{ finding.commit }}</code>
                <span class="grcp-secret-detail-muted">{{ finding.commitSubject }}</span>
                <Button
                  variant="ghost"
                  size="xsmall"
                  dense
                  :icon="copiedKey === `hash:${finding.id}` ? 'check' : 'contentCopy'"
                  :title="i18n.repoCleanSecretCopyCommit"
                  @click.stop="copyText(`hash:${finding.id}`, finding.commit)"
                />
              </div>
              <div class="grcp-secret-detail-row">
                <span class="grcp-secret-detail-label">{{ i18n.repoCleanSecretDetailAuthor }}</span>
                <span>{{ finding.author }}</span>
                <span class="grcp-secret-detail-muted">{{ formatDateTime(finding.committedAt) }}</span>
              </div>
              <div
                v-if="finding.locations.length > 1"
                class="grcp-secret-detail-row grcp-secret-detail-row--column"
              >
                <span class="grcp-secret-detail-label">{{ i18n.repoCleanSecretDetailLocations }}</span>
                <ul class="grcp-secret-locations">
                  <li
                    v-for="loc in finding.locations"
                    :key="`${loc.commit}:${loc.path}:${loc.line}`"
                  >
                    <span class="grcp-secret-location-path">{{ pathText(loc) }}</span>
                    <span class="grcp-secret-location-commit">{{ shortCommit(loc.commit) }}</span>
                    <span class="grcp-secret-detail-muted">{{ formatDate(loc.committedAt) }}</span>
                  </li>
                </ul>
              </div>
              <p class="grcp-secret-detail-hint">
                {{ i18n.repoCleanSecretDetailHint }}
              </p>
              <div class="grcp-secret-detail-row">
                <Button
                  variant="ghost"
                  size="xsmall"
                  dense
                  icon="textDiff"
                  @click.stop="emit('openCommitDiff', finding)"
                >{{ i18n.repoCleanSecretOpenCommitDiff }}</Button>
              </div>
            </div>
          </div>
        </div>

        <div class="grcp-secrets-footer">
          <!-- 自定义批量：勾选当前筛选下可处理的命中后一次加入；全选/清空由左侧复选框控制 -->
          <span
            v-if="addable.length > 0"
            class="grcp-secret-check"
            :title="fmt(i18n.repoCleanSecretSelectAll, addable.length)"
          >
            <Checkbox
              binary
              size="xsmall"
              :model-value="allAddableSelected"
              :indeterminate="selectedAddable.length > 0 && !allAddableSelected"
              :label="fmt(i18n.repoCleanSecretSelectAll, addable.length)"
              @update:model-value="toggleSelectAll"
            />
          </span>
          <Button
            v-if="selectedAddable.length > 0"
            variant="primary"
            size="xsmall"
            dense
            icon="databaseRemoveOutline"
            @click="emit('addSelected', selectedAddable)"
          >{{ fmt(i18n.repoCleanSecretAddSelected, selectedAddable.length) }}</Button>
          <Button
            v-if="ignoredCount > 0"
            variant="ghost"
            size="xsmall"
            dense
            icon="eye"
            @click="emit('unignoreAll')"
          >{{ fmt(i18n.repoCleanSecretUnignoreAll, ignoredCount) }}</Button>
          <span class="grcp-secrets-privacy">{{ i18n.repoCleanSecretPrivacy }}</span>
        </div>

        <p
          v-if="result.scannedAt"
          class="grcp-secrets-last"
        >{{ fmt(i18n.repoCleanSecretLastScan, relativeTime(result.scannedAt, i18n)) }} · {{ fmt(i18n.repoCleanSecretTook, formatDuration(result.durationMs)) }}</p>
      </template>
    </template>
  </section>
</template>

<script setup lang="ts">
// gitPush 仓库清理：敏感信息扫描区块（只做渲染/转发；扫描状态在 useRepoSecretScan）
import type {
  SecretCategory,
  SecretFinding,
  SecretScanProgress,
  SecretScanResult,
  SecretScanScope,
  SecretSeverity,
} from "../../types"
import { Icon } from "@iconify/vue"
import { computed, ref, watch } from "vue"
import { copyToClipboard } from "@/utils/domUtils"
import { formatDate, formatDateTime, relativeTime } from "../../utils/format"
import { fmtTemplate } from "../../utils/i18nFormat"
import { formatDuration } from "../../utils/pipelineGraph"
import { useKeyedCopyFeedback } from "../../composables/useCopyFeedback"
import {
  SECRET_SCAN_RECENT_COMMITS,
  canCleanFinding,
  secretSeverityVariant,
} from "../../utils/secretScan"
import { secretCategoryLabel, secretRuleLabel, secretSeverityLabel } from "../../utils/secretRules"
import HelpPopover from "../common/HelpPopover.vue"
import Button from "@/components/Button.vue"
import Checkbox from "@/components/Checkbox.vue"
import ProgressBar from "@/components/ProgressBar.vue"
import Select from "@/components/Select.vue"
import Tag from "@/components/Tag.vue"

const props = defineProps<{
  i18n: Record<string, any>
  /** 可见命中（已过滤忽略；结果本身按严重度排序） */
  findings: SecretFinding[]
  scanning: boolean
  progress: SecretScanProgress
  result: SecretScanResult | null
  error: string
  /** 大文件体检/批量体检进行中：避免同时压满本地 git 池 */
  busy: boolean
  /** 刚跑完 BFG 清理：提示重新扫描 */
  staleAfterClean: boolean
  ignoredCount: number
  /** 自动校验远程已开启：主扫描按钮已含 fetch --prune，不再单独显示复核按钮 */
  autoPrune: boolean
  /** 远端复核进行中 */
  pruning: boolean
  /** 远端复核失败原因（远程状态未知，但离线结果仍有效） */
  pruneError: string
}>()

const emit = defineEmits<{
  run: [scope: SecretScanScope]
  cancel: []
  /** 手动 fetch --prune 后重扫 */
  prune: [scope: SecretScanScope]
  addFinding: [finding: SecretFinding]
  addSelected: [findings: SecretFinding[]]
  ignore: [id: string]
  unignoreAll: []
  openCommitDiff: [finding: SecretFinding]
}>()

/** 严重度筛选（GitHub secret scanning 的筛选条同款：只切换展示，不改扫描结果） */
type SeverityFilter = "all" | SecretSeverity

/** 扫描范围（本地状态；本次会话内保持，不持久化） */
const scope = ref<SecretScanScope>("all")
/** 当前严重度筛选 */
const severityFilter = ref<SeverityFilter>("all")
/** 当前展开的命中 id（点击行展开详情；同一时间只展开一条，避免长列表失控） */
const expandedId = ref<string | null>(null)

/** 复制反馈（按 key 区分行内不同按钮；2 秒后自动还原） */
const { copiedKey, notifyCopied } = useKeyedCopyFeedback()

/** 新一轮结果回来时收起旧展开项（旧 id 可能已不存在） */
watch(() => props.result?.scannedAt, () => {
  expandedId.value = null
  severityFilter.value = "all"
})

/** 点击行：展开/收起详情（操作按钮 stop 冒泡，不会误触） */
function toggleExpanded(id: string): void {
  expandedId.value = expandedId.value === id ? null : id
}

/** 范围下拉：默认全部历史；快速模式只扫最近 N 个提交 */
const scopeOptions = computed(() => [
  { value: "all", label: props.i18n.repoCleanSecretScopeAll },
  { value: "recent", label: fmtTemplate(props.i18n.repoCleanSecretScopeRecent, SECRET_SCAN_RECENT_COMMITS) },
])

/** 当前范围与上次结果不一致：提示重扫，避免把旧范围结果当新口径 */
const staleScope = computed(() => !!props.result && props.result.scope !== scope.value)

/** 严重度筛选条（只列出有命中的档位 + 全部；保持 GitHub 风格的轻量切换） */
const filterTabs = computed(() => {
  const counts: Record<SecretSeverity, number> = { critical: 0, high: 0, medium: 0 }
  for (const finding of props.findings) counts[finding.severity]++
  const tabs: Array<{ value: SeverityFilter, label: string, count: number }> = [
    { value: "all", label: props.i18n.repoCleanSecretFilterAll, count: props.findings.length },
    { value: "critical", label: severityLabel("critical"), count: counts.critical },
    { value: "high", label: severityLabel("high"), count: counts.high },
    { value: "medium", label: severityLabel("medium"), count: counts.medium },
  ]
  return tabs.filter((tab) => tab.value === "all" || tab.count > 0)
})

/** 某一档的口径文案键（字面量表：动态拼接键会让 i18n 覆盖率护栏失效） */
const SEVERITY_TEXT_KEY: Record<SecretSeverity, string> = {
  critical: "repoCleanSecretSeverityCritical",
  high: "repoCleanSecretSeverityHigh",
  medium: "repoCleanSecretSeverityMedium",
}

/** 当前筛选下的展示行 */
const filteredFindings = computed(() =>
  severityFilter.value === "all"
    ? props.findings
    : props.findings.filter((finding) => finding.severity === severityFilter.value),
)

/** 可加入清理计划的命中（跟随当前筛选；批量加入只处理看得见的范围） */
const addable = computed(() => filteredFindings.value.filter((finding) => canCleanFinding(finding)))

/** 勾选集合（键 = finding id；与该命中是否可自动处理无关，渲染时再判 disabled） */
const selected = ref<Set<string>>(new Set())

/** 已勾选且当前可加入的命中（切换筛选/重扫会清空，避免加入看不见的项） */
const selectedAddable = computed(() => addable.value.filter((finding) => selected.value.has(finding.id)))

const allAddableSelected = computed(() =>
  addable.value.length > 0 && selectedAddable.value.length === addable.value.length,
)

/** 勾选/取消单条（Set 需整体替换才触发响应） */
function toggleSelected(id: string): void {
  const next = new Set(selected.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  selected.value = next
}

/** 全选当前筛选下可处理的命中；已全选时再点即清空 */
function toggleSelectAll(): void {
  selected.value = allAddableSelected.value
    ? new Set()
    : new Set(addable.value.map((finding) => finding.id))
}

// 重扫/切换筛选后清空勾选：旧 id 可能已不存在，也避免把被筛掉的项带进计划
watch(() => props.findings, () => { selected.value = new Set() })
watch(severityFilter, () => { selected.value = new Set() })

/** 某一档的口径说明（挂到筛选片与 Tag 的 title 上，避免只靠颜色分级） */
function severityText(severity: SecretSeverity): string {
  return String(props.i18n[SEVERITY_TEXT_KEY[severity]] ?? "")
}

/** 严重度帮助条目（点筛选条右侧的 ? 打开；三档由规则决定，不是主观分级） */
const severityHelpItems = computed(() => [
  { icon: "mdi:shield-alert-outline", text: severityText("critical") },
  { icon: "mdi:alert-circle-outline", text: severityText("high") },
  { icon: "mdi:information-outline", text: severityText("medium") },
  { icon: "mdi:flask-outline", text: String(props.i18n.repoCleanSecretSeverityDowngrade ?? "") },
])

/** 进度文案：阶段优先（统计范围 / HEAD 复查），否则报数字 */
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

/** 进度百分比（总数未知时 0，ProgressBar 仍会显示底部轨道） */
const progressPercent = computed(() => {
  const total = props.progress.totalCommits
  if (total <= 0) return 0
  return Math.min(100, Math.round((props.progress.scannedCommits / total) * 100))
})

/** 帮助条目：范围/启发式/处置顺序/隐私，长文案放弹层 */
const helpItems = computed(() => [
  { icon: "mdi:shield-lock-outline", text: String(props.i18n.repoCleanSecretHelpScope ?? "") },
  { icon: "mdi:alert-circle-outline", text: String(props.i18n.repoCleanSecretHelpHeuristic ?? "") },
  { icon: "mdi:shield-key", text: String(props.i18n.repoCleanSecretHelpRemediate ?? "") },
  { icon: "mdi:lock-outline", text: String(props.i18n.repoCleanSecretHelpPrivacy ?? "") },
])

function fmt(template: string, ...args: (string | number)[]): string {
  return fmtTemplate(template, ...args)
}

function onScopeChange(value: string | number | boolean | null): void {
  if (value === "all" || value === "recent") scope.value = value
}

/** 复制一段内容并给对应按钮反馈（key 用于区分同一行里的多个复制按钮） */
async function copyText(key: string, text: string): Promise<void> {
  if (!text) return
  const ok = await copyToClipboard(text)
  if (ok) notifyCopied(key)
}

function canClean(finding: SecretFinding): boolean {
  return canCleanFinding(finding)
}

function ruleLabel(finding: SecretFinding): string {
  return secretRuleLabel(props.i18n, finding.ruleId)
}

function categoryLabel(category: SecretCategory): string {
  return secretCategoryLabel(props.i18n, category)
}

function severityLabel(severity: SecretSeverity): string {
  return secretSeverityLabel(props.i18n, severity)
}

function severityVariant(severity: SecretSeverity): "danger" | "warning" | "secondary" {
  return secretSeverityVariant(severity)
}

/** 路径 + 行号（文件级规则行号为 0，只显示路径） */
function pathText(item: { path: string, line: number }): string {
  return item.line > 0 ? `${item.path}:${item.line}` : item.path
}

function shortCommit(commit: string): string {
  return commit.slice(0, 8)
}

function occurrencesText(finding: SecretFinding): string {
  return fmtTemplate(props.i18n.repoCleanSecretOccurrences, finding.occurrences)
}
</script>

<style lang="scss">
@use "../../styles/RepoCleanSecrets.scss";
</style>
