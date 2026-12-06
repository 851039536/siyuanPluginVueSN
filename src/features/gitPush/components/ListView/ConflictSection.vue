<!-- Git 冲突信息展示区 -->
<template>
  <div
    v-if="conflicts?.length"
    class="gp-conflict-bar"
  >
    <div class="gp-conflict-header">
      <Icon
        icon="mdi:alert-circle"
        height="12"
      />
      <!-- 冲突标题（"检测到合并冲突" + 共 N 个文件） -->
      <span>{{ i18n.conflictDetected }}（{{ i18n.conflictFileCount.replace('{0}', String(conflicts.length)) }}）</span>
    </div>
    <div class="gp-conflict-files">
      <span
        v-for="f in conflicts.slice(0, 5)"
        :key="f.path"
        class="gp-conflict-file"
      >
        {{ f.path }}
        <!-- 悬停提示：按冲突操作类型给出「这一侧到底是谁」（rebase 的 ours = 上游，与 merge 相反） -->
        <Button
          variant="ghost"
          size="xsmall"
          dense
          icon="fileDocumentCheckOutline"
          :title="oursTitle"
          @click="$emit('resolveConflict', f.path, 'ours')"
        />
        <!-- 悬停提示：同上 -->
        <Button
          variant="ghost"
          size="xsmall"
          dense
          icon="fileDownloadOutline"
          :title="theirsTitle"
          @click="$emit('resolveConflict', f.path, 'theirs')"
        />
      </span>
      <!-- 超过 5 个：提示还有多少，逐块处理请在「处理冲突」里做 -->
      <span
        v-if="conflicts.length > 5"
        class="gp-conflict-more"
      >{{ i18n.conflictMoreFiles.replace('{0}', String(conflicts.length - 5)) }}</span>
    </div>
    <div class="gp-conflict-actions">
      <!-- "处理冲突"：打开冲突处理弹窗（查看冲突块、按块选边、标记已解决） -->
      <Button
        variant="ghost"
        size="xsmall"
        dense
        icon="merge"
        :title="i18n.conflictManageHint"
        @click="$emit('manageConflicts')"
      >
        {{ i18n.conflictManage }}
      </Button>
      <!-- 继续当前操作：merge → 提交合并；cherry-pick / revert / rebase → 各自的 --continue -->
      <Button
        v-if="conflictType !== 'none'"
        variant="ghost"
        size="xsmall"
        dense
        icon="sourceCommit"
        :title="continueHint"
        @click="$emit('continueMerge')"
      >
        {{ continueLabel }}
      </Button>
      <!-- "终止操作"（中止合并/变基/拣选/回滚；危险操作：悬停变红由 .gp-btn-danger 提供） -->
      <Button
        class="gp-btn-danger"
        variant="ghost"
        size="xsmall"
        dense
        icon="refreshLeft"
        @click="$emit('abortMerge')"
      >
        {{ i18n.conflictAbort }}
      </Button>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { ConflictFile, ConflictOpType } from "../../types"
import { computed } from "vue"
import { Icon } from "@iconify/vue"
import Button from "@/components/Button.vue"

const props = defineProps<{
  conflicts: ConflictFile[] | undefined
  i18n: Record<string, any>
  /** 进行中的冲突操作类型（决定两侧按钮的人话称呼；merge 之外的语义不同） */
  conflictType?: ConflictOpType
}>()

/** 本次冲突里 `--ours` 侧到底是谁：merge=本地分支，rebase=上游，其余=当前分支 */
const oursTitle = computed(() => {
  switch (props.conflictType) {
    case "rebase": return props.i18n.keepOursRebase
    case "cherry-pick":
    case "revert": return props.i18n.keepOursApplied
    default: return props.i18n.keepOurs
  }
})

/** 本次冲突里 `--theirs` 侧到底是谁：merge=远程，rebase=你正在重放的提交，其余=被应用的提交 */
const theirsTitle = computed(() => {
  switch (props.conflictType) {
    case "rebase": return props.i18n.keepTheirsRebase
    case "cherry-pick":
    case "revert": return props.i18n.keepTheirsApplied
    default: return props.i18n.keepTheirs
  }
})

/** 「继续」按钮文案：按进行中的操作类型换称呼，避免拣选冲突也显示「继续合并」 */
const continueLabel = computed(() => {
  switch (props.conflictType) {
    case "cherry-pick": return props.i18n.conflictContinueCherryPick
    case "revert": return props.i18n.conflictContinueRevert
    case "rebase": return props.i18n.conflictContinueRebase
    default: return props.i18n.continueMerge
  }
})

const continueHint = computed(() => {
  switch (props.conflictType) {
    case "cherry-pick": return props.i18n.conflictContinueHintCherryPick
    case "revert": return props.i18n.conflictContinueHintRevert
    case "rebase": return props.i18n.conflictContinueHintRebase
    default: return props.i18n.continueMergeHint
  }
})

defineEmits<{
  resolveConflict: [file: string, strategy: "theirs" | "ours"]
  abortMerge: []
  /** 冲突全部解决后完成合并提交（仅 merge 操作提供入口） */
  continueMerge: []
  /** 打开「冲突处理」弹窗（逐文件冲突块 + 按块选边） */
  manageConflicts: []
}>()
</script>
