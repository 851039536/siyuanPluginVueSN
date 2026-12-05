<!-- 远程差异弹窗的单侧提交单元格：并排列对齐时复用同一套行内容（hash / 标题 / 规模 / 风险 / 作者时间） -->
<template>
  <div
    class="rcd-cell"
    :class="[`rcd-cell--${side}`, { 'is-open': expanded }]"
    role="button"
    tabindex="0"
    :aria-expanded="expanded"
    :title="entry.message"
    @click="emit('toggle', entry.hash)"
    @keydown.enter.prevent="emit('toggle', entry.hash)"
    @keydown.space.prevent="emit('toggle', entry.hash)"
  >
    <div class="rcd-cell-line">
      <span
        class="rcd-hash"
        :title="`${entry.hash}\n${i18n.copyHash}`"
        role="button"
        tabindex="0"
        @click.stop="copyHash"
        @keydown.enter.stop.prevent="copyHash"
        @keydown.space.stop.prevent="copyHash"
      >{{ copied ? i18n.copied : shortHash(entry.hash) }}</span>
      <span class="rcd-subject">{{ entry.message }}</span>
    </div>
    <div class="rcd-cell-meta">
      <!-- 命中「双方都改」文件：合并时可能冲突，优先于规模/作者展示 -->
      <span
        v-if="entry.risky"
        class="rcd-risk"
        :title="i18n.remoteCommitsCommitRiskyTip"
      >{{ i18n.remoteCommitsCommitRisky }}</span>
      <!-- 两侧提交信息一致（hash 可能不同）：解释这一行为什么左右各有一条 -->
      <span
        v-if="contentState === 'same'"
        class="rcd-content rcd-content--same"
        :title="i18n.remoteCommitsContentTip"
      >{{ i18n.remoteCommitsContentSameChip }}</span>
      <!-- 标题相同但 patch-id 对不上：伪对应，必须当真实差异处理 -->
      <span
        v-else-if="contentState === 'different'"
        class="rcd-content rcd-content--diff"
        :title="i18n.remoteCommitsContentTip"
      >{{ i18n.remoteCommitsContentDiffChip }}</span>
      <span
        v-else-if="matched"
        class="rcd-match"
        :title="i18n.remoteCommitsMatchedTip"
      >{{ i18n.remoteCommitsMatchedChip }}</span>
      <span
        v-if="entry.fileCount !== undefined"
        class="rcd-stat"
        :title="statText"
      >{{ statText }}</span>
      <span class="rcd-author">{{ entry.author }}</span>
      <span
        class="rcd-date"
        :title="entry.date"
      >{{ relativeTime(entry.date, i18n) }}</span>
    </div>
  </div>
</template>

<script setup lang="ts">
// 远程差异弹窗的单侧提交单元格（左右两列按行对齐时复用；自身只负责展示与复制 hash，
// 展开/收起由父层按 hash 统一裁决 —— 同时只展开一条，避免一屏叠出多个文件列表）。
// 样式在 styles/RemoteCommitCell.scss（类名与弹窗的并排栅格解耦，窄屏规则也在这里）。
import type { DivergedCommitEntry } from "../../types"
import { computed } from "vue"
import { copyToClipboard } from "@/utils/domUtils"
import { useCopyFeedback } from "../../composables/useCopyFeedback"
import { relativeTime } from "../../utils"
import { fmtTemplate } from "../../utils/i18nFormat"

const props = defineProps<{
  i18n: Record<string, any>
  entry: DivergedCommitEntry
  /** 当前单元格属于远程侧还是本地侧（决定左侧强调色） */
  side: "remote" | "local"
  /** 两侧提交信息一致（hash 可能因 rebase/cherry-pick 不同），用于展示「信息一致」标记 */
  matched: boolean
  /** patch-id 内容比对结论：same / different / unknown（未知时只说「信息一致」） */
  contentState: "same" | "different" | "unknown"
  /** 是否已展开该提交的文件清单 */
  expanded: boolean
}>()

const emit = defineEmits<{
  /** 点击整行：请求父层切换展开状态（携带 hash，父层无需再读 props） */
  toggle: [hash: string]
}>()

const { copied, notifyCopied } = useCopyFeedback()

const statText = computed(() => fmtTemplate(
  props.i18n.remoteCommitsCommitStat,
  props.entry.fileCount ?? 0,
  props.entry.add ?? 0,
  props.entry.del ?? 0,
))

function shortHash(hash: string): string {
  return hash.slice(0, 7)
}

/** 复制完整 hash（与 Reflog / 提交日志同一交互：点击即复制，行内短暂显示「已复制」） */
async function copyHash(): Promise<void> {
  const ok = await copyToClipboard(props.entry.hash)
  if (ok) notifyCopied()
}
</script>

<style lang="scss">
@use "../../styles/RemoteCommitCell.scss";
</style>
