<!-- gitPush 仓库清理大文件体检操作条（阈值 + 全部项目快筛 + 单项目体检） -->
<template>
  <div class="grcp-scanbar">
    <!-- 大文件阈值：只影响单项目体检，故放在 blobs Tab 的操作条上 -->
    <Select
      :model-value="thresholdMb"
      class="grcp-threshold-select"
      size="xsmall"
      :options="thresholdOptions"
      :title="i18n.repoCleanThresholdTitle"
      :disabled="scanning || batchRunning || pruning || reclaiming"
      @change="onThresholdChange"
    />

    <!-- 主操作靠右：先全项目快筛（定位空间），再单项目体检（看明细） -->
    <div class="grcp-scanbar-actions">
      <Button
        variant="ghost"
        size="xsmall"
        dense
        icon="magnify"
        :loading="batchRunning && batchMode === 'quick'"
        :disabled="scanning || batchRunning || pruning || reclaiming"
        :title="i18n.repoCleanBatchQuickTip"
        @click="emit('runAll')"
      >{{ batchRunning && batchMode === "quick" ? i18n.repoCleanBatchRunning : i18n.repoCleanBatchRun }}</Button>
      <Button
        variant="primary"
        size="xsmall"
        dense
        :icon="scanning ? 'loading' : 'magnify'"
        :loading="scanning"
        :disabled="scanning || batchRunning || pruning || reclaiming"
        @click="emit('runScan')"
      >{{ scanned ? i18n.auditRerun : i18n.repoCleanRun }}</Button>
    </div>
  </div>
</template>

<script setup lang="ts">
// gitPush 仓库清理大文件体检操作条：阈值下拉 + 全部项目快筛 + 单项目体检。
// 从原 RepoCleanToolbar 拆出，放在 Tab 内容顶部；阈值与扫描只服务 blobs，不再占用全局吸顶区。
import { computed } from "vue"
import Button from "@/components/Button.vue"
import Select from "@/components/Select.vue"
import { thresholdOptionsOf } from "../../utils/repoClean"

const props = defineProps<{
  i18n: Record<string, any>
  /** 大文件阈值（MB） */
  thresholdMb: number
  scanning: boolean
  /** 是否已跑过一次体检（决定按钮文案「开始体检 / 重新体检」） */
  scanned: boolean
  /** 全部项目体检是否在跑（与单项目扫描互斥） */
  batchRunning: boolean
  /** 全部项目体检的模式：按钮 loading 只落在实际运行的那个入口上 */
  batchMode: "quick" | "deep"
  /** 远端引用复核（fetch --prune）进行中 */
  pruning: boolean
  /** 回收旧历史对象（reflog 过期 + gc）进行中：写操作期间禁止发起扫描 */
  reclaiming: boolean
}>()

const emit = defineEmits<{
  updateThreshold: [mb: number]
  runScan: []
  /** 全部项目快筛（每条 count-objects） */
  runAll: []
}>()

/** 阈值下拉选项（"≥ 10 MB"；持久化值不在档位内时由 thresholdOptionsOf 补一项） */
const thresholdOptions = computed(() =>
  thresholdOptionsOf(props.thresholdMb).map((mb) => ({ value: mb, label: `≥ ${mb} MB` })),
)

function onThresholdChange(v: string | number | boolean | null) {
  const n = Number(v)
  if (Number.isFinite(n) && n > 0) emit("updateThreshold", n)
}
</script>

<style lang="scss">
@use "../../styles/RepoCleanScanBar.scss";
</style>
