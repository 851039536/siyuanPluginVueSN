<!-- 分支与提交记录列表 -->
<template>
  <div class="bcl-panel">
    <!-- 搜索栏：搜索 + 刷新 + 全局搜索 + 操作说明 -->
    <div class="bcl-search">
      <Icon
        icon="mdi:magnify"
        height="12"
        class="bcl-search-icon"
      />
      <!-- 搜索输入框（placeholder："搜索提交信息..."；清空入口由 Input 内建，Escape 亦可清空） -->
      <Input
        v-model="searchKeyword"
        class="bcl-search-input"
        size="xsmall"
        clearable
        :placeholder="i18n.commitSearchPlaceholder"
        @keydown.esc="searchKeyword = ''"
      />
      <!-- 刷新提交日志 -->
      <Button
        class="bcl-refresh-btn"
        variant="ghost"
        size="xsmall"
        dense
        :icon="loading ? 'loading' : 'refresh'"
        :loading="loading"
        :title="i18n.refreshCommitLog"
        @click.stop="$emit('refreshCommitLog')"
      />
      <!-- 全局提交搜索（按信息 / 作者 / 时间 / 代码内容检索历史） -->
      <Button
        class="bcl-search-btn"
        variant="ghost"
        size="xsmall"
        dense
        icon="magnify"
        :title="`${i18n.commitSearchOpen}\n${i18n.commitSearchTip}`"
        @click.stop="$emit('openSearch')"
      />
      <!-- 操作说明：集中解释行内每个图标按钮的作用 -->
      <Button
        class="bcl-help-btn"
        variant="ghost"
        size="xsmall"
        dense
        icon="helpCircleOutline"
        :title="i18n.commitActionsHelpOpen"
        @click.stop="$emit('openCommitHelp')"
      />
    </div>

    <!-- 加载中提示 -->
    <div
      v-if="loading"
      class="bcl-loading"
    >
      <Icon
        icon="mdi:loading"
        class="gp-spin"
        height="12"
      />
      <!-- "加载中..." -->
      <span>{{ i18n.loading }}</span>
    </div>

    <!-- 空状态（"暂无提交记录" / 有搜索词时"无匹配结果"） -->
    <div
      v-else-if="filteredEntries.length === 0"
      class="bcl-empty"
    >
      {{ searchKeyword ? i18n.commitListNoMatch : i18n.commitListEmpty }}
    </div>

    <!-- 提交记录列表 -->
    <div
      v-else
      class="bcl-list"
    >
      <div
        v-for="entry in paged"
        :key="entry.hash"
        :ref="(el) => setRowEl(entry.hash, el)"
        class="bcl-entry"
      >
        <span class="bcl-graph">
          <CommitGraph
            :row="graphRowOf(entry.hash)"
            :lane-count="graphLayout.laneCount"
            :head="isHeadEntry(entry)"
          />
        </span>
        <span
          class="bcl-hash"
          role="button"
          tabindex="0"
          :title="`${entry.hash}\n${i18n.copyHash}`"
          :aria-label="i18n.copyHash"
          @click.stop="copyHash(entry.hash)"
          @keydown.enter.stop.prevent="copyHash(entry.hash)"
          @keydown.space.stop.prevent="copyHash(entry.hash)"
        >
          <Icon
            v-if="copied && copiedHash === entry.hash"
            icon="mdi:check"
            height="11"
          />
          <template v-else>{{ shortHash(entry.hash) }}</template>
        </span>
        <!-- 分支/HEAD 引用装饰（Tag 已由下方 bcl-tags 展示，这里过滤掉 tag: 前缀避免重复） -->
        <span
          v-if="entryBranchRefs(entry).length"
          class="bcl-refs"
          :title="entryBranchRefs(entry).join('\n')"
        >
          <Tag
            v-for="ref in entryBranchRefs(entry).slice(0, 2)"
            :key="ref"
            class="bcl-ref-chip"
            variant="secondary"
            size="xsmall"
            icon="sourceBranch"
          >{{ refLabel(ref) }}</Tag>
          <Tag
            v-if="entryBranchRefs(entry).length > 2"
            class="bcl-ref-more"
            variant="secondary"
            size="xsmall"
          >+{{ entryBranchRefs(entry).length - 2 }}</Tag>
        </span>
        <!-- 该提交已命中的 Tag 徽标（tag→hash 映射；远程推送状态见徽标悬停提示） -->
        <span
          v-if="entryTags(entry.hash).length"
          class="bcl-tags"
          :title="entryTags(entry.hash).join(', ')"
        >
          <Tag
            v-for="tagName in entryTags(entry.hash).slice(0, 2)"
            :key="tagName"
            class="bcl-tag-chip"
            variant="primary"
            size="xsmall"
            icon="tagOutline"
            :title="tagPushTitle(tagName)"
          >{{ tagName }}</Tag>
          <Tag
            v-if="entryTags(entry.hash).length > 2"
            class="bcl-tag-more"
            variant="secondary"
            size="xsmall"
          >+{{ entryTags(entry.hash).length - 2 }}</Tag>
        </span>
        <span
          class="bcl-msg bcl-msg--clickable"
          role="button"
          tabindex="0"
          @click.stop="$emit('fixCommit', entry)"
          @keydown.enter.stop.prevent="$emit('fixCommit', entry)"
          @keydown.space.stop.prevent="$emit('fixCommit', entry)"
        >{{ entry.message }}</span>
        <!-- 打 Tag 按钮（行悬停/聚焦时显示） -->
        <Button
          class="bcl-tag-btn"
          variant="ghost"
          size="xsmall"
          dense
          icon="tagPlusOutline"
          :title="`${i18n.createTag}\n${i18n.commitTagTip}`"
          @click.stop="$emit('addTag', entry)"
        />
        <!-- 重置到此提交（行悬停/聚焦时显示；点击弹出模式选择弹窗） -->
        <Button
          class="bcl-reset-btn"
          variant="ghost"
          size="xsmall"
          dense
          icon="history"
          :title="`${i18n.resetOpen}\n${i18n.commitResetTip}`"
          @click.stop="$emit('resetTo', entry)"
        />
        <!-- 拣选此提交到当前分支 -->
        <Button
          class="bcl-pick-btn"
          variant="ghost"
          size="xsmall"
          dense
          icon="sourceBranch"
          :title="`${i18n.cherryPickOpen}\n${i18n.commitCherryPickTip}`"
          @click.stop="$emit('cherryPick', entry)"
        />
        <!-- 还原此提交（生成反向提交） -->
        <Button
          class="bcl-revert-btn"
          variant="ghost"
          size="xsmall"
          dense
          icon="undoVariant"
          :title="`${i18n.revertOpen}\n${i18n.commitRevertTip}`"
          @click.stop="$emit('revertCommit', entry)"
        />
        <!-- 交互式变基：以该提交为区间最老一条，重排 / 合并 / 改写 / 丢弃 -->
        <Button
          class="bcl-rebase-btn"
          variant="ghost"
          size="xsmall"
          dense
          icon="rebase"
          :title="`${i18n.rebaseOpen}\n${i18n.commitRebaseTip}`"
          @click.stop="$emit('rebaseFrom', entry)"
        />
        <!-- 删除提交按钮（行悬停/聚焦时显示；点击弹出删除确认弹窗） -->
        <Button
          class="bcl-drop-btn"
          variant="ghost"
          size="xsmall"
          dense
          icon="deleteOutline"
          :title="`${i18n.dropCommitOpen}\n${i18n.commitDropTip}`"
          @click.stop="$emit('dropCommit', entry)"
        />
        <span class="bcl-meta">
          <span class="bcl-author">{{ entry.author }}</span>
          <span
            class="bcl-date"
            :title="entry.date"
          >
            <span>{{ relativeTime(entry.date, i18n) }}</span>
            <span class="bcl-date-day">{{ formatDate(entry.date) }}</span>
          </span>
        </span>

        <!--
          单行提示：提交信息全文 + 该提交的变更规模（悬停时按 hash 现取）+ 点击修正说明。
          锚点是整行（悬停 hash/作者/空白处也能看到），提交信息 span 的原生 title 已移除，
          不会再出现「原生气泡盖住行数气泡」的两套提示。
          180ms 显示延迟让快速扫过列表时不发 git；结果由父层缓存，二次悬停 0 进程。
        -->
        <Tooltip
          :target="() => rowEls.get(entry.hash) ?? null"
          placement="top"
          size="xsmall"
          :max-width="360"
          :show-delay="180"
          @show="requestStat?.(entry.hash)"
        >
          <span class="bcl-tip-msg">{{ entry.message }}</span>
          <span
            v-if="hasStat(entry.hash)"
            class="bcl-stat"
          >
            <span>{{ statFiles(entry.hash) }}</span>
            <span class="bcl-stat-sep">·</span>
            <span class="bcl-stat-add">{{ statInsertions(entry.hash) }}</span>
            <span class="bcl-stat-sep">·</span>
            <span class="bcl-stat-del">{{ statDeletions(entry.hash) }}</span>
          </span>
          <span
            v-else-if="statStatusOf(entry.hash) === 'loading'"
            class="bcl-stat bcl-stat--muted"
          >{{ i18n.commitStatLoading }}</span>
          <span
            v-else-if="statStatusOf(entry.hash) === 'error'"
            class="bcl-stat bcl-stat--muted"
          >{{ i18n.commitStatFailed }}</span>
          <span
            v-else-if="hasNoStat(entry.hash)"
            class="bcl-stat bcl-stat--muted"
          >{{ i18n.commitStatNone }}</span>
          <span class="bcl-tip-fix">{{ i18n.commitFixTip }}</span>
        </Tooltip>
      </div>
      <!-- 数据一次取回（上限 COMMIT_LOG_ALL_LIMIT），DOM 按页追加：先挂首页，避免一次创建数千行 -->
      <LoadMoreButton
        v-if="hasMore"
        :i18n="i18n"
        :visible="paged.length"
        :total="filteredEntries.length"
        @load-more="loadMore"
      />
      <!-- 到达抓取上限时说明列表实为最近 N 条，避免把截断当成完整历史 -->
      <div
        v-if="logCapped"
        class="bcl-limit-hint"
      >
        {{ limitHint }}
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import type {
  CommitLogEntry,
  CommitStat,
} from "../../types"
import type { GraphRow } from "../../utils/graphLanes"
import { Icon } from "@iconify/vue"
import {
  computed,
  ref,
} from "vue"
import Button from "@/components/Button.vue"
import Input from "@/components/Input.vue"
import Tag from "@/components/Tag.vue"
import Tooltip from "@/components/Tooltip.vue"
import { copyToClipboard } from "@/utils/domUtils"
import LoadMoreButton from "../common/LoadMoreButton.vue"
import CommitGraph from "./CommitGraph.vue"
import { useCopyFeedback } from "../../composables/useCopyFeedback"
import { usePagedList } from "../../composables/usePagedList"
import { COMMIT_LOG_ALL_LIMIT } from "../../types/meta"
import {
  filterCommitsByKeyword,
  formatDate,
  relativeTime,
} from "../../utils"
import { assignGraphLanes } from "../../utils/graphLanes"
import { fmtTemplate } from "../../utils/i18nFormat"

const props = defineProps<{
  i18n: Record<string, any>
  entries: CommitLogEntry[]
  loading: boolean
  /** Tag 指向 commit 的映射（完整 hash → Tag 名数组），供行内展示 */
  tagCommitMap?: Map<string, string[]>
  /** 各远程已有的 Tag 名列表（remote 名 → Tag 名数组），供推送状态展示 */
  remoteTags?: Map<string, string[]>
  /**
   * 单条提交的变更规模（完整 hash → 统计；`null` = 已取但该提交没有单提交改动量）。
   * `undefined` = 还没取过（父层在 requestStat 后写入）。
   */
  statOf?: (hash: string) => CommitStat | null | undefined
  /** 取数状态（loading / error；取到结果后无值） */
  statStatusOf?: (hash: string) => "loading" | "error" | undefined
  /** 请求某条提交的变更规模（悬停气泡打开时调用；父层负责单飞与缓存） */
  requestStat?: (hash: string) => void
}>()

/** 事件统一由模板里的 $emit 派发，脚本侧不再需要 emit 引用 */
defineEmits<{
  refreshCommitLog: []
  fixCommit: [entry: CommitLogEntry]
  addTag: [entry: CommitLogEntry]
  resetTo: [entry: CommitLogEntry]
  cherryPick: [entry: CommitLogEntry]
  revertCommit: [entry: CommitLogEntry]
  /** 打开全局提交搜索 */
  openSearch: []
  /** 打开「提交操作说明」弹窗 */
  openCommitHelp: []
  /** 以该提交为区间最老一条打开交互式变基 */
  rebaseFrom: [entry: CommitLogEntry]
  dropCommit: [entry: CommitLogEntry]
}>()

const searchKeyword = ref("")

/**
 * 展示用列表 = 关键字过滤后的全部日志（提交信息子串 **或** 提交 ID 前缀，见 utils/commitFilter）。
 *
 * 条数不再由用户选（原「200 / 300 / … / 全部」下拉已移除）：卡片固定抓取全量（上限
 * COMMIT_LOG_ALL_LIMIT），这里只负责搜索，DOM 层再交给 usePagedList 分页追加。
 */
const filteredEntries = computed(() => filterCommitsByKeyword(props.entries, searchKeyword.value))

/**
 * 单页渲染条数：数据一次取回，DOM 按页追加。
 *
 * 500 是「15 屏滚动量」与「一次挂载的组件数」的折中：列表可见区只有 300px（约 15 行），
 * 一次挂 5000 行等于让 99% 的行做无用挂载（每行 6 个按钮 + 图标 + 提交图 + Tooltip）。
 */
const LOG_PAGE_SIZE = 500
const {
  paged,
  hasMore,
  loadMore,
} = usePagedList(filteredEntries, LOG_PAGE_SIZE)

/** 日志是否已到抓取上限（数据被截断，列表底部要说明实为最近 N 条） */
const logCapped = computed(() => props.entries.length >= COMMIT_LOG_ALL_LIMIT)
const limitHint = computed(() => fmtTemplate(props.i18n.commitLogCappedHint, COMMIT_LOG_ALL_LIMIT))
// 换搜索词或底层日志换了新数组时回到首页：filteredEntries 是 computed，
// 两者任一变化都会产出新数组，页码回首页由 usePagedList 内置，无需手写 watch

// ── 提交图 ──
// 只对「已渲染的行」计算 lane：布局算法是前缀稳定的（第 i 行只依赖前 i 行的占位），
// 翻页加载更多时，已渲染行的 lane 不会变化。
const graphLayout = computed(() =>
  assignGraphLanes(paged.value.map((entry) => ({
    hash: entry.hash,
    parents: entry.parents ?? [],
  }))))
const graphRowMap = computed(() => new Map(graphLayout.value.rows.map((row) => [row.hash, row])))
/** 兜底行：正常不会命中（布局与渲染同源），避免模板里写非空断言 */
const EMPTY_GRAPH_ROW: GraphRow = {
  hash: "",
  lane: 0,
  incoming: false,
  through: [],
  links: [],
  laneCount: 1,
}

function graphRowOf(hash: string): GraphRow {
  return graphRowMap.value.get(hash) ?? EMPTY_GRAPH_ROW
}

/** HEAD 节点实心高亮：%D 里 HEAD 一定以 `HEAD ->` 或 `HEAD` 开头 */
function isHeadEntry(entry: CommitLogEntry): boolean {
  return entry.refs?.some((ref) => ref === "HEAD" || ref.startsWith("HEAD ->")) ?? false
}

/** 分支类引用装饰（`tag: xxx` 由 bcl-tags 里的 Tag 徽标负责，不重复展示） */
function entryBranchRefs(entry: CommitLogEntry): string[] {
  return (entry.refs ?? []).filter((ref) => !ref.startsWith("tag: "))
}

/** 芯片文案：`HEAD -> main` 只显示分支名 main */
function refLabel(ref: string): string {
  return ref.replace(/^HEAD ->\s*/, "")
}

/** 短 hash（前 7 位）→ Tag 名数组。tagCommitMap 键与日志条目 hash 均为完整 hash（%H / %(objectname)），直接精确匹配 */
const shortTagMap = computed(() => props.tagCommitMap ?? new Map<string, string[]>())

function entryTags(hash: string): string[] {
  return shortTagMap.value.get(hash) ?? []
}

/** Tag 名 → 已推送的远程名数组 */
const tagRemoteMap = computed(() => {
  const map = new Map<string, string[]>()
  if (!props.remoteTags) return map
  for (const [remote, tags] of props.remoteTags) {
    for (const t of tags) {
      const arr = map.get(t)
      if (arr) arr.push(remote)
      else map.set(t, [remote])
    }
  }
  return map
})

function tagRemotes(tag: string): string[] {
  return tagRemoteMap.value.get(tag) ?? []
}

/** Tag 徽标 tooltip：列出已推送的远程名，未推送（且远程数据可用）时提示 */
function tagPushTitle(tag: string): string {
  const remotes = tagRemotes(tag)
  return remotes.length ? `${tag} → ${remotes.join(", ")}` : `${tag} · ${props.i18n.tagNotPushed}`
}

// ── 提交行数提示（每行一个 Tooltip，锚点为整行）──
//
// 锚点用整行而不是只挂提交信息：用户「把鼠标移到某条提交上」可能落在 hash / 作者 / 空白处，
// 只挂提交信息会导致「悬停了却没反应」。提示气泡里同时给出提交信息全文与行数，所以悬停任意
// 位置看到的都是同一份信息；提交信息 span 的原生 title 已移除，不会与气泡互相盖。

/** 行元素（hash → DOM）：作为该行 Tooltip 的定位锚点 */
const rowEls = new Map<string, HTMLElement>()

/** v-for 内的函数 ref：登记/注销锚点元素（元素移除时 Vue 传 null，同步清理避免残留） */
function setRowEl(hash: string, el: unknown) {
  if (el instanceof HTMLElement) rowEls.set(hash, el)
  else rowEls.delete(hash)
}

/** 取该提交的变更规模（未加载 → undefined；已取但无单提交改动量 → null） */
function statOf(hash: string): CommitStat | null | undefined {
  return props.statOf?.(hash)
}

/** 是否已拿到统计（合并 / 空改动提交为 false，走 hasNoStat 的提示分支） */
function hasStat(hash: string): boolean {
  return statOf(hash) != null
}

/** 是否「已取但该提交确实没有单提交改动量」（merge / 空改动提交） */
function hasNoStat(hash: string): boolean {
  return statOf(hash) === null
}

/** 取数状态（loading / error），未请求或已取到结果为 undefined */
function statStatusOf(hash: string): "loading" | "error" | undefined {
  return props.statStatusOf?.(hash)
}

/** 变更规模文案（三段均为 i18n 文案，随语言切换；增删两段在样式上分别着绿/红） */
function statFiles(hash: string): string {
  const stat = statOf(hash)
  return stat ? props.i18n.commitStatFiles.replace("{0}", String(stat.files)) : ""
}

function statInsertions(hash: string): string {
  const stat = statOf(hash)
  return stat ? props.i18n.commitStatInsertions.replace("{0}", stat.insertions.toLocaleString()) : ""
}

function statDeletions(hash: string): string {
  const stat = statOf(hash)
  return stat ? props.i18n.commitStatDeletions.replace("{0}", stat.deletions.toLocaleString()) : ""
}

// ── hash 展示与复制：数据层为完整 hash（%H），行内空间有限只显示前 7 位，
//    悬停 tooltip 展示完整 hash，点击复制完整 hash（复制反馈复用 useCopyFeedback）──

/** 行内显示用的短 hash（前 7 位；完整 hash 经悬停 tooltip 与点击复制获得） */
function shortHash(hash: string): string {
  return hash.slice(0, 7)
}

/** 复制反馈（2s 对勾；定时器清理由 composable 承担） */
const {
  copied,
  notifyCopied,
} = useCopyFeedback()
/** 最近复制的 hash（多行各自反馈，只亮当前复制的行） */
const copiedHash = ref("")

/** 点击 hash 复制完整哈希（git 定位/分享用；短展示不妨碍拿全值） */
async function copyHash(hash: string) {
  const ok = await copyToClipboard(hash)
  if (!ok) return
  copiedHash.value = hash
  notifyCopied()
}
</script>

<style lang="scss">
@use "../../styles/BranchCommitList.scss";
</style>
