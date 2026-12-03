<!-- gitPush 仓库清理大文件列表区块（Top N 表格 + 时间/HEAD 标记 + 体积占比条形 + 分页加载） -->
<template>
  <div class="grcp-section">
    <!-- 区块标题："大文件 Top 50" + 条数徽章 + 列口径说明（时间/来源/HEAD 释义） -->
    <div class="grcp-section-title">
      {{ i18n.repoCleanTopBlobs }}
      <span class="grcp-section-count">{{ blobs.length }}</span>
      <HelpPopover
        :i18n="i18n"
        :title="i18n.repoCleanHelpTitle"
        :items="helpItems"
        placement="down"
      />
    </div>

    <div
      class="grcp-list"
      :class="{ 'grcp-list--no-time': !hasTime }"
    >
      <!-- 列标题：与数据行同一套网格对齐；窄窗退化为换行流时隐藏（见 SCSS） -->
      <div class="grcp-list-head">
        <span>{{ i18n.repoCleanColSize }}</span>
        <span v-if="hasTime">{{ i18n.repoCleanColTime }}</span>
        <span>{{ i18n.repoCleanColShare }}</span>
        <span>{{ i18n.repoCleanAnchorCol }}</span>
        <span>{{ i18n.repoCleanColPath }}</span>
        <span aria-hidden="true" />
      </div>

      <div
        v-for="row in pagedRows"
        :key="row.hash"
        class="grcp-item"
      >
        <div class="grcp-item-head">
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
            :title="row.inHead ? i18n.repoCleanDeleteInHeadTip : i18n.repoCleanDeleteFromHistory"
          >
            <Button
              variant="ghost"
              size="xsmall"
              dense
              icon="deleteOutline"
              :disabled="row.inHead"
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
import type { RepoBlobItem } from "../../types"
import { computed } from "vue"
import Button from "@/components/Button.vue"
import HelpPopover from "../common/HelpPopover.vue"
import LoadMoreButton from "../common/LoadMoreButton.vue"
import { formatBytes } from "@/utils/format"
import { formatDate, formatDateTime } from "../../utils"
import { fmtTemplate } from "../../utils/i18nFormat"
import { usePagedList } from "../../composables/usePagedList"

/** 大文件行视图：预计算量级条形宽度与占打包体积比 */
interface BlobRow extends RepoBlobItem {
  /** 量级条形宽度（0~100，相对**榜首文件**归一化） */
  pct: number
  /** 占 .git 打包体积的百分比文案（绝对口径，供右侧标注） */
  shareText: string
  /** 来源样式修饰类后缀（local / remote / other，见 anchorKindOf） */
  anchorKind: string
  /** 来源标签文案（已渲染，缺失时为 "-" 而非 undefined） */
  anchorLabel: string
  /** 来源说明文案（悬停） */
  anchorTip: string
}

const props = defineProps<{
  i18n: Record<string, any>
  /** 最大 blob Top N（降序） */
  blobs: RepoBlobItem[]
  /** .git 打包体积（占比分母，字节） */
  packSize: number
  /** 大文件阈值（MB，仅展示用） */
  thresholdMb: number
}>()

const emit = defineEmits<{
  /** 行内删除：把该 blob 交给父面板预填「按文件名删除」清理计划 */
  deleteBlob: [blob: RepoBlobItem]
}>()

/** 列表分页数据源 */
const pagedSource = computed(() => props.blobs)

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

/** 列口径说明（弹层条目）：时间列 / 来源列 / HEAD 标记；长文案放弹层，表格里只留数据 */
const helpItems = computed(() => [
  { icon: "mdi:clock-outline", text: String(props.i18n.repoCleanHelpTime ?? "") },
  { icon: "mdi:source-branch", text: String(props.i18n.repoCleanHelpAnchor ?? "") },
  { icon: "mdi:alert-circle-outline", text: String(props.i18n.repoCleanHelpHead ?? "") },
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
    const kind = anchorKindOf(b)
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

/**
 * 锚定来源分类（与 RepoCleanOps 的赋值口径一一对应）。
 *
 * `anchor` 仅在**本地不可达**时才被赋值，故 `undefined` 本身即代表"本地分支/标签可达"。
 * 这里补全为显式三态，让最常见的正常态也有标注（否则用户无法判断该文件是否已被本地分支锚定）。
 */
function anchorKindOf(b: RepoBlobItem): "local" | "remote" | "other" {
  if (!b.anchor) return "local"
  return b.anchor === "remote" ? "remote" : "other"
}
</script>
