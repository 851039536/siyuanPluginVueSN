<!-- gitPush 仓库清理大文件列表区块（全部超阈值 blob + 时间/HEAD 标记 + 体积占比条形 + 分页加载） -->
<template>
  <div class="grcp-section">
    <!-- 区块标题：大文件列表 + 条数徽章 + 列口径说明（时间/来源/HEAD 释义）+ 批量清理入口 -->
    <div class="grcp-section-title">
      {{ i18n.repoCleanTopBlobs }}
      <span class="grcp-section-count">{{ blobs.length }}</span>
      <HelpPopover
        :i18n="i18n"
        :title="i18n.repoCleanHelpTitle"
        :items="helpItems"
        placement="down"
      />
      <!-- 全选 + 清理所选：全选范围是整个列表（含尚未「加载更多」出来的行），按钮直接显示计数 -->
      <span class="grcp-title-actions">
        <Checkbox
          class="grcp-select-all"
          binary
          size="xsmall"
          :model-value="allSelected"
          :indeterminate="someSelected && !allSelected"
          :disabled="busy"
          :label="i18n.repoCleanSelectAll"
          :title="i18n.repoCleanSelectAll"
          @update:model-value="toggleSelectAll"
        />
        <Button
          variant="ghost"
          size="xsmall"
          dense
          icon="deleteOutline"
          :disabled="busy || (selectedCount === 0 && folderGlobs.length === 0)"
          :title="i18n.repoCleanDeleteSelected"
          @click="emitDeleteSelected"
        >
          {{ i18n.repoCleanDeleteSelected }}
          <span
            v-if="selectedCount > 0"
            class="grcp-select-count"
          >{{ selectedCount }}</span>
        </Button>
      </span>
    </div>

    <!-- 产物目录规则：一键勾选匹配的大文件，并把目录名带入 BFG --delete-folders -->
    <div
      class="grcp-rule-bar"
      role="group"
      :aria-label="i18n.repoCleanRuleTitle"
    >
      <span class="grcp-rule-bar-title">
        {{ i18n.repoCleanRuleTitle }}
        <span
          v-if="appliedRuleIds.length > 0"
          class="grcp-rule-chip-count"
        >· {{ fmtTemplate(i18n.repoCleanRuleApplied, appliedRuleIds.length) }}</span>
      </span>
      <button
        v-for="rule in normalRules"
        :key="rule.id"
        type="button"
        class="grcp-rule-chip"
        :class="{ 'is-active': ruleHashes.has(rule.id) }"
        :aria-pressed="ruleHashes.has(rule.id)"
        :disabled="busy || ruleDisabled(rule.id)"
        :title="ruleDisabled(rule.id) ? i18n.repoCleanRuleEmptyTip : ''"
        @click="toggleRule(rule.id)"
      >
        <span>{{ i18n[rule.labelKey] }}</span>
        <span class="grcp-rule-chip-count">{{ ruleMatchText(rule.id) }}</span>
      </button>
      <Button
        v-if="riskyRules.length > 0"
        variant="ghost"
        size="xsmall"
        dense
        :icon="showRiskyRules ? 'chevronUp' : 'chevronDown'"
        :aria-expanded="showRiskyRules"
        @click="showRiskyRules = !showRiskyRules"
      >{{ i18n.repoCleanRuleMore }}</Button>
    </div>

    <!-- 风险目录默认折叠：vendor/build/IDE 配置可能被有意提交 -->
    <div
      v-if="showRiskyRules"
      class="grcp-rule-bar grcp-rule-bar--risky"
    >
      <button
        v-for="rule in riskyRules"
        :key="rule.id"
        type="button"
        class="grcp-rule-chip grcp-rule-chip--risky"
        :class="{ 'is-active': ruleHashes.has(rule.id) }"
        :aria-pressed="ruleHashes.has(rule.id)"
        :disabled="busy || ruleDisabled(rule.id)"
        :title="ruleDisabled(rule.id) ? i18n.repoCleanRuleEmptyTip : ''"
        @click="toggleRule(rule.id)"
      >
        <span>{{ i18n[rule.labelKey] }}</span>
        <span class="grcp-rule-chip-count">{{ ruleMatchText(rule.id) }}</span>
      </button>
      <span class="grcp-rule-risky-hint">{{ i18n.repoCleanRuleRiskyHint }}</span>
    </div>

    <!-- 标签释义：HEAD 徽章不只影响解读，还决定该行能否勾选/删除，只靠悬停提示没人会发现 -->
    <div class="grcp-item-legend">
      <span class="grcp-item-legend-item">
        <span
          class="grcp-item-anchor grcp-item-anchor--head grcp-item-legend-swatch"
          :title="i18n.repoCleanInHeadTip"
        >{{ i18n.repoCleanInHead }}</span>
        <span class="grcp-item-legend-text">{{ i18n.repoCleanInHeadLegendInHead }}</span>
      </span>
      <span class="grcp-item-legend-item">
        <span class="grcp-item-legend-plain">{{ i18n.repoCleanLegendNoFlag }}</span>
        <span class="grcp-item-legend-text">{{ i18n.repoCleanInHeadLegendClean }}</span>
      </span>
    </div>

    <!-- 远端残留分支：解释「远程引用」到底来自哪几个分支（BFG 只重写本地，远端独有分支它碰不到）。
         判定基于本地 refs/remotes/*（体检离线）；「重新校验」联网 prune 后才反映远端真实状态。 -->
    <div
      v-if="remoteStale.length > 0"
      class="grcp-remote-stale-row"
    >
      <p
        class="grcp-remote-stale-note"
        :title="remoteStale.map(repoRemoteRefLabel).join('\n')"
      >{{ remoteStaleText }}</p>
      <Button
        variant="ghost"
        size="xsmall"
        dense
        :icon="pruning ? 'loading' : 'refresh'"
        :loading="pruning"
        :disabled="pruning || busy"
        :title="i18n.repoCleanPruneRemotesTip"
        @click="emit('prune')"
      >{{ i18n.repoCleanPruneRemotes }}</Button>
    </div>
    <!-- 复核失败单独一行：部分远程失败时成功的远程已 prune，残留清单可能整体消失，错误不能跟着消失 -->
    <p
      v-if="pruneError"
      class="grcp-remote-stale-error"
    >{{ pruneError }}</p>

    <div
      class="grcp-list"
      :class="{ 'grcp-list--no-time': !hasTime }"
    >
      <!-- 列标题：与数据行同一套网格对齐；窄窗退化为换行流时隐藏（见 SCSS） -->
      <div class="grcp-list-head">
        <span aria-hidden="true" />
        <span>{{ i18n.repoCleanColSize }}</span>
        <span v-if="hasTime">{{ i18n.repoCleanColTime }}</span>
        <span :title="i18n.repoCleanColShareTip">{{ i18n.repoCleanColShare }}</span>
        <span :title="i18n.repoCleanAnchorLegend">{{ i18n.repoCleanAnchorCol }}</span>
        <span>{{ i18n.repoCleanColPath }}</span>
        <span aria-hidden="true" />
      </div>

      <div
        v-for="row in pagedRows"
        :key="row.hash"
        class="grcp-item"
      >
        <div class="grcp-item-head">
          <!-- 行首复选框：选中键 = blob hash（同一路径的不同历史版本是不同 blob，不能用 path 作键）；
               仍在 HEAD 或文件名含 { } / 逗号时不可选（BFG 无法按名合并清理） -->
          <div class="grcp-item-check">
            <Checkbox
              binary
              size="xsmall"
              :model-value="selectedHashes.has(row.hash)"
              :disabled="busy || !rowSelectable(row) || coveredHashes.has(row.hash)"
              :aria-label="i18n.repoCleanSelectRow"
              :title="coveredHashes.has(row.hash) ? i18n.repoCleanRuleCoveredTip : rowSelectTitle(row)"
              @update:model-value="toggleSelect(row.hash)"
            />
          </div>
          <!-- 体积（$vp-mono，title 显示精确字节数） -->
          <span
            class="grcp-item-size"
            :title="`${row.size} B`"
          >{{ formatBytes(row.size, 1) }}</span>
          <!-- 最后变更时间（悬停看完整时间 + 首次引入 + 提交数；时间轴缺失时显示 —） -->
          <span
            v-if="hasTime"
            class="grcp-item-time"
            :title="timeTooltip(row)"
          >{{ timeText(row) }}</span>
          <!-- 占 .git 打包体积百分比（体积已由左侧数字承担，此处补充"占仓库多少"的口径） -->
          <span
            class="grcp-item-share"
            :title="`${i18n.repoCleanOfPackSize}`"
          >{{ row.shareText }}</span>
          <!-- 来源徽章：三态全覆盖（本地可达 / 远程引用 / 其他引用）；
               额外标出「仍在 HEAD」——BFG 默认保护最新提交，命中即本轮清不掉 -->
          <span class="grcp-item-tags">
            <span
              class="grcp-item-anchor"
              :class="`grcp-item-anchor--${row.anchorKind}`"
              :title="row.anchorTip"
            >{{ row.anchorLabel }}</span>
            <span
              v-if="row.inHead"
              class="grcp-item-anchor grcp-item-anchor--head"
              :title="i18n.repoCleanInHeadTip"
            >{{ i18n.repoCleanInHead }}</span>
          </span>
          <!-- 路径（超长省略，title 保留全文） -->
          <span
            class="grcp-item-path"
            :title="row.path"
          >{{ row.path }}</span>
          <!-- 行内删除：按文件名预填 BFG 计划；仍在 HEAD 时禁用（BFG 保护 HEAD，清了也不降体积）。
               tooltip 挂在外层 span 上：disabled 按钮在部分浏览器不触发 hover 提示。 -->
          <span
            class="grcp-item-actions"
            :title="deleteTitle(row)"
          >
            <Button
              variant="ghost"
              size="xsmall"
              dense
              icon="deleteOutline"
              :disabled="busy || !rowSelectable(row)"
              :aria-label="i18n.repoCleanDeleteFromHistory"
              @click="emit('deleteBlob', row)"
            />
          </span>
        </div>
        <!-- 量级条形：相对榜首文件归一化（见 pct 注释） -->
        <div class="grcp-item-bar-wrap">
          <div
            class="grcp-item-bar"
            :style="{ width: `${row.pct}%` }"
          />
        </div>
      </div>
    </div>
    <!-- 加载更多 -->
    <LoadMoreButton
      v-if="pagedHasMore"
      :i18n="i18n"
      :visible="pagedVisibleCount"
      :total="pagedSource.length"
      @load-more="pagedLoadMore"
    />
  </div>
</template>

<script setup lang="ts">
// gitPush 仓库清理大文件列表区块（本地分页 + 占比条形 + 时间/HEAD 附加事实）
import type { RepoBlobItem, RepoRemoteRef } from "../../types"
import { computed, ref, watch } from "vue"
import Button from "@/components/Button.vue"
import Checkbox from "@/components/Checkbox.vue"
import HelpPopover from "../common/HelpPopover.vue"
import LoadMoreButton from "../common/LoadMoreButton.vue"
import { formatBytes } from "@/utils/format"
import { formatDate, formatDateTime } from "../../utils"
import { fmtTemplate } from "../../utils/i18nFormat"
import { ARTIFACT_RULES, artifactFolderGlobs, matchArtifactRules } from "../../utils/artifactRules"
import type { BlobRuleSelection } from "../../utils/artifactRules"
import { blobDeleteGlob, blobDeleteGlobReason, repoRemoteRefLabel } from "../../utils/repoClean"
import { usePagedList } from "../../composables/usePagedList"

/** 大文件行视图：预计算量级条形宽度与占打包体积比 */
interface BlobRow extends RepoBlobItem {
  /** 量级条形宽度（0~100，相对**榜首文件**归一化） */
  pct: number
  /** 占 .git 打包体积的百分比文案（绝对口径，供右侧标注） */
  shareText: string
  /** 来源样式修饰类后缀（local / remote / other，由 RepoBlobItem.anchor 映射） */
  anchorKind: string
  /** 来源标签文案（已渲染，缺失时为 "-" 而非 undefined） */
  anchorLabel: string
  /** 来源说明文案（悬停） */
  anchorTip: string
}

const props = defineProps<{
  i18n: Record<string, any>
  /** 大文件展示列表（体积降序）：全部超阈值 blob，不足 50 条时用最大 blob 补齐 */
  blobs: RepoBlobItem[]
  /** .git 打包体积（占比分母，字节） */
  packSize: number
  /** 远端残留分支（diverged / remote-only，最多 20 条）：解释「远程引用」来自哪里 */
  remoteStale: RepoRemoteRef[]
  /** 远端残留分支完整条数（remoteStale 被截断时用于文案） */
  remoteStaleCount: number
  /** 扫描/全部体检进行中：此时不允许发起联网复核（避免读写引用交错） */
  busy: boolean
  /** fetch --prune 复核进行中 */
  pruning: boolean
  /** 上一次复核的失败说明（空串 = 无失败） */
  pruneError: string
}>()

const emit = defineEmits<{
  /** 行内删除：把该 blob 交给父面板预填「按文件名删除」清理计划 */
  deleteBlob: [blob: RepoBlobItem]
  /** 批量删除：把所选 blob（可空）与已应用的目录规则交给父面板合并成清理计划 */
  deleteBlobs: [blobs: RepoBlobItem[], rules: BlobRuleSelection]
  /** 远端状态复核：fetch --prune 全部远程后由父面板重扫 */
  prune: []
}>()

/** 远端残留提示：列出具体分支名；超过 20 条时补「等 N 个」 */
const remoteStaleText = computed(() => {
  const names = props.remoteStale.map(repoRemoteRefLabel).join("、")
  const total = Math.max(props.remoteStaleCount, props.remoteStale.length)
  const suffix = total > props.remoteStale.length ? ` 等 ${total} 个` : ""
  return fmtTemplate(String(props.i18n.repoCleanRemoteStale ?? ""), total, `${names}${suffix}`)
})

/** 列表分页数据源 */
const pagedSource = computed(() => props.blobs)

/** 手动勾选的 blob hash（同一路径的不同历史版本是不同 blob，不能用 path 作键） */
const manualHashes = ref<Set<string>>(new Set())
/** 规则自动勾选的 hash：规则 id → hash 集合；取消单行时从所有集合移除（手选覆盖规则） */
const ruleHashes = ref<Map<string, Set<string>>>(new Map())
/** 风险规则默认折叠，避免误删 vendor / IDE 配置 */
const showRiskyRules = ref(false)

/** 已应用规则（保持 Map 键顺序 = 点击顺序） */
const appliedRuleIds = computed(() => [...ruleHashes.value.keys()])

/** 最终勾选 = 手选 ∪ 规则自动勾选 */
const selectedHashes = computed(() => {
  const union = new Set(manualHashes.value)
  for (const hashes of ruleHashes.value.values()) {
    for (const hash of hashes) union.add(hash)
  }
  return union
})

/** 规则带来的 BFG --delete-folders 目录名（已去重；按命中行校准仓库里的大小写） */
const folderGlobs = computed(() => {
  const ids = appliedRuleIds.value
  if (ids.length === 0) return []
  const paths = props.blobs
    .filter((blob) => matchArtifactRules(blob.path).some((rule) => ids.includes(rule.id)))
    .map((blob) => blob.path)
  return artifactFolderGlobs(ids, paths)
})
const normalRules = ARTIFACT_RULES.filter((rule) => !rule.risky)
const riskyRules = ARTIFACT_RULES.filter((rule) => rule.risky)

/**
 * 已被目录规则覆盖的行：这些行会随整个目录删除，单独取消勾选没有意义，
 * 因此禁用复选框并提示「关闭规则才能保留」。
 */
const coveredHashes = computed(() => {
  const ids = new Set(appliedRuleIds.value)
  if (ids.size === 0) return new Set<string>()
  return new Set(props.blobs
    .filter((blob) => matchArtifactRules(blob.path).some((rule) => ids.has(rule.id)))
    .map((blob) => blob.hash))
})

/** 可勾选的行：仍在 HEAD 的不可清；文件名无法安全表达成 BFG glob 的也不可清 */
function rowSelectable(row: RepoBlobItem): boolean {
  return !row.inHead && blobDeleteGlob(row.path) !== null
}

/** 行复选框悬停说明（不可选时讲清原因，可选时给出操作名） */
function rowSelectTitle(row: RepoBlobItem): string {
  // 扫描/复核/回收期间一律禁用：此时列表可能来自上一轮，不能拿它构建清理计划
  if (props.busy) return String(props.i18n.repoCleanScanning ?? "")
  if (row.inHead) return String(props.i18n.repoCleanDeleteInHeadTip ?? "")
  const reason = blobDeleteGlobReason(row.path)
  if (reason === "glob-meta") return String(props.i18n.repoCleanSelectGlobMeta ?? "")
  if (reason) return String(props.i18n.repoCleanSelectNameInvalid ?? "")
  return String(props.i18n.repoCleanSelectRow ?? "")
}

/** 行内删除按钮悬停：不可删时必须说明原因（原实现只在 HEAD 时给提示，非法文件名点了静默无反应） */
function deleteTitle(row: RepoBlobItem): string {
  if (props.busy) return String(props.i18n.repoCleanScanning ?? "")
  if (row.inHead) return String(props.i18n.repoCleanDeleteInHeadTip ?? "")
  const reason = blobDeleteGlobReason(row.path)
  if (reason === "glob-meta") return String(props.i18n.repoCleanSelectGlobMeta ?? "")
  if (reason) return String(props.i18n.repoCleanSelectNameInvalid ?? "")
  return String(props.i18n.repoCleanDeleteFromHistory ?? "")
}

/** 全选范围 = 整个列表（包含尚未「加载更多」出来的行） */
const selectableBlobs = computed(() => props.blobs.filter(rowSelectable))
const allSelected = computed(() =>
  selectableBlobs.value.length > 0
  && selectableBlobs.value.every((blob) => selectedHashes.value.has(blob.hash)),
)
const someSelected = computed(() => selectableBlobs.value.some((blob) => selectedHashes.value.has(blob.hash)))
const selectedCount = computed(() => selectedHashes.value.size)

/** 勾选/取消单行：取消会覆盖规则自动勾选（之后重开规则才会再加回来） */
function toggleSelect(hash: string): void {
  if (selectedHashes.value.has(hash)) {
    const manual = new Set(manualHashes.value)
    manual.delete(hash)
    manualHashes.value = manual
    const rules = new Map(ruleHashes.value)
    for (const [id, hashes] of rules) {
      if (!hashes.has(hash)) continue
      const next = new Set(hashes)
      next.delete(hash)
      rules.set(id, next)
    }
    ruleHashes.value = rules
    return
  }
  const manual = new Set(manualHashes.value)
  manual.add(hash)
  manualHashes.value = manual
}

/** 全选/全不选（三态：全选后再点即清空手选与规则） */
function toggleSelectAll(): void {
  if (allSelected.value) {
    manualHashes.value = new Set()
    ruleHashes.value = new Map()
    return
  }
  manualHashes.value = new Set(selectableBlobs.value.map((blob) => blob.hash))
}

/** 每条规则在当前列表里的匹配数与可勾选数（一次遍历算完，供 chip 文案/禁用态共用） */
const ruleStatsMap = computed(() => {
  const stats = new Map<string, { matched: number, selectable: number }>()
  for (const rule of ARTIFACT_RULES) stats.set(rule.id, { matched: 0, selectable: 0 })
  for (const blob of props.blobs) {
    const selectable = rowSelectable(blob)
    for (const rule of matchArtifactRules(blob.path)) {
      const item = stats.get(rule.id)
      if (!item) continue
      item.matched++
      if (selectable) item.selectable++
    }
  }
  return stats
})

/** 当前列表零匹配的规则不可应用：避免用户在无关仓库里点一下就把同名目录从历史整片删掉 */
function ruleDisabled(ruleId: string): boolean {
  return (ruleStatsMap.value.get(ruleId)?.matched ?? 0) === 0
}

/** 规则 chip 文案："匹配 N / 可选 M" */
function ruleMatchText(ruleId: string): string {
  const stats = ruleStatsMap.value.get(ruleId)
  if (!stats) return ""
  return fmtTemplate(String(props.i18n.repoCleanRuleMatch ?? ""), stats.matched, stats.selectable)
}

/**
 * 应用/撤销规则：
 * - 应用：把当前列表里匹配且可选的行并入该规则集合；目录规则会额外带入 --delete-folders；
 * - 撤销：只移除该规则自动勾选的行，手选行保留；
 * - 零匹配规则直接拒绝（UI 已禁用，这里再兜一层，防止模板/脚本改动绕过禁用态）。
 */
function toggleRule(ruleId: string): void {
  const rules = new Map(ruleHashes.value)
  if (rules.has(ruleId)) {
    rules.delete(ruleId)
    ruleHashes.value = rules
    return
  }
  if (ruleDisabled(ruleId)) return
  const hashes = new Set(props.blobs
    .filter((blob) => rowSelectable(blob) && matchArtifactRules(blob.path).some((rule) => rule.id === ruleId))
    .map((blob) => blob.hash))
  rules.set(ruleId, hashes)
  ruleHashes.value = rules
}

/** 把所选行与目录规则交给父面板（rows 可为空：只按目录清理也是合法计划） */
function emitDeleteSelected(): void {
  const ruleIds = appliedRuleIds.value
  // 已被目录规则覆盖的行不再生成按文件名删除的 glob：
  // 否则 bin/app.dll 会变成全局 app.dll 删除，误伤目录外的同名文件
  const rows = props.blobs.filter((blob) =>
    selectedHashes.value.has(blob.hash)
    && !(ruleIds.length > 0 && matchArtifactRules(blob.path).some((rule) => ruleIds.includes(rule.id))),
  )
  if (rows.length === 0 && folderGlobs.value.length === 0) return
  emit("deleteBlobs", rows, { folderGlobs: folderGlobs.value })
}

// 重扫 / 换项目 / 换阈值后 blobs 换新数组：清空手选与规则，避免把旧结果带进新计划
watch(() => props.blobs, () => {
  manualHashes.value = new Set()
  ruleHashes.value = new Map()
  showRiskyRules.value = false
})

/** 本地分页（每页 20，与违规列表同 usePagedList 模式；重新扫描换新数组时自动回首页） */
const {
  visibleCount: pagedVisibleCount,
  paged: pagedBlobs,
  hasMore: pagedHasMore,
  loadMore: pagedLoadMore,
} = usePagedList(pagedSource, 20)

/**
 * 是否展示「最后变更」列。
 * 时间轴是附加信息（git log --raw 超时/超输出上限时整体缺失），全都没有时整列隐藏，
 * 避免整列 "—" 占位造成视觉噪音。
 */
const hasTime = computed(() => props.blobs.some((b) => !!b.lastChangedAt))

/** 口径与规则说明（弹层条目）：打包体积口径 / 时间列 / 来源列 / HEAD 标记 / 产物目录规则；长文案放弹层，表格里只留数据 */
const helpItems = computed(() => [
  // 口径总说明放第一条：打包体积是压缩后的整个对象库，不等于列表体积之和（含不可达旧历史）
  { icon: "mdi:database-outline", text: String(props.i18n.repoCleanHelpPackSize ?? "") },
  { icon: "mdi:clock-outline", text: String(props.i18n.repoCleanHelpTime ?? "") },
  { icon: "mdi:source-branch", text: String(props.i18n.repoCleanHelpAnchor ?? "") },
  { icon: "mdi:alert-circle-outline", text: String(props.i18n.repoCleanHelpHead ?? "") },
  { icon: "mdi:folder-outline", text: String(props.i18n.repoCleanRuleFolderHint ?? "") },
])

/** 时间列文案（YYYY-MM-DD；缺失显示 "—" 保持列对齐） */
function timeText(row: BlobRow): string {
  return row.lastChangedAt ? formatDate(row.lastChangedAt) : "—"
}

/** 时间列悬停：完整时间 + 首次引入 + 涉及提交数（首次/次数可能与最后变更同日，仍需完整信息排障） */
function timeTooltip(row: BlobRow): string {
  if (!row.lastChangedAt) return ""
  return fmtTemplate(
    String(props.i18n.repoCleanTimeTip ?? ""),
    formatDateTime(row.lastChangedAt),
    row.firstSeenAt ? formatDate(row.firstSeenAt) : "—",
    row.touchCount ?? 0,
  )
}

/**
 * 行视图：量级条形 + 占比文案。
 *
 * 条形宽度相对**榜首文件**归一化（而非 .git 总体积）：单个 blob 占整个仓库通常只有百分之几，
 * 按 packSize 归一化时所有条都短到几乎不可见，条形等于没传递信息。
 * 按榜首归一化后条长表示「该文件相对最大文件的量级」，与绝对体积数字配合才可读
 * （百分比 = 相对最大值取整，非零体积保底 2% 可见）。
 *
 * shareText 仍报**占打包体积**的绝对口径 —— 条形与文字各承担一个维度，互不重复。
 */
const pagedRows = computed<BlobRow[]>(() => {
  // 扫描结果已按体积降序，榜首即 blobs[0]；分页切片从 0 开始，故与当前页最大值等价
  const topSize = props.blobs[0]?.size ?? 0
  return pagedBlobs.value.map((b) => {
    // 锚定来源由体检侧显式赋值（local / remote / other），这里只做「类型 → 样式后缀 / i18n 键」映射
    const kind = b.anchor
    const suffix = kind === "local" ? "Local" : kind === "remote" ? "Remote" : "Other"
    return {
      ...b,
      // 最小值 2%：非零体积一定留可见残段，避免"有文件却看不到条"
      pct: topSize > 0 && b.size > 0 ? Math.max(2, (b.size / topSize) * 100) : 0,
      shareText: props.packSize > 0 ? `${((b.size / props.packSize) * 100).toFixed(1)}%` : "—",
      anchorKind: kind,
      // 在此渲染文案（而非在模板里按 key 查），i18n 缺键时降级为 "-" 而不是渲染出 undefined
      anchorLabel: String(props.i18n[`repoCleanAnchor${suffix}`] ?? "-"),
      anchorTip: String(props.i18n[`repoCleanAnchor${suffix}Tip`] ?? ""),
    }
  })
})
</script>
