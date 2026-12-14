<!-- gitPush 仓库清理当前项目概览（错误 / 首次加载 / 未扫描引导 / 空仓库 / KPI 卡） -->
<template>
  <div class="grcp-kpis">
    <!-- 扫描失败提示（非空时展示；替代原 alert） -->
    <div
      v-if="scanError"
      class="grcp-error"
    >
      <Icon
        icon="mdi:alert-circle-outline"
        height="12"
      />
      <span>{{ i18n.repoCleanFailed }}: {{ scanError }}</span>
    </div>

    <!-- 扫描中占位（首次扫描时） -->
    <div
      v-if="scanning && !hasRun"
      class="gp-loading"
    >
      <Loader />
      <!-- 加载中文案："扫描中…" -->
      <span class="gp-loading-text">{{ i18n.repoCleanScanning }}</span>
    </div>

    <!-- 未扫描：引导态（一行流程说明，主操作在上方操作条） -->
    <EmptyState
      v-else-if="!hasRun"
      icon="mdi:broom"
      :text="i18n.repoCleanNotRun"
    >
      <template #action>
        <p class="grcp-guide">{{ i18n.repoCleanGuide }}</p>
      </template>
    </EmptyState>

    <template v-else-if="result">
      <!-- 空状态：无可达对象（空仓库） -->
      <EmptyState
        v-if="result.objectCount === 0"
        icon="mdi:source-commit"
        :text="i18n.repoCleanNoData"
      />

      <!-- 总览卡片（共享 StatCardGrid：窄窗口自动降列；平级呈现各维度） -->
      <StatCardGrid
        v-else
        :min-width="96"
        :cards="overviewCards"
      />
    </template>
  </div>
</template>

<script setup lang="ts">
// gitPush 仓库清理当前项目概览：从 index.vue 抽出，只负责错误/加载/引导/空仓库/KPI 呈现。
// 数字只在这里出现一次；顶部操作条不再重复一份指标行。
// 「不可达对象」的说明行与回收入口拆在 RepoCleanOrphanNote（含确认弹窗与执行态），本组件保持纯展示。
import type { RepoScanResult } from "../../types"
import type { StatCardItem } from "../common/StatCardGrid.vue"
import { computed } from "vue"
import { Icon } from "@iconify/vue"
import Loader from "@/components/Loader.vue"
import { formatBytes } from "@/utils/format"
import EmptyState from "../common/EmptyState.vue"
import StatCardGrid from "../common/StatCardGrid.vue"
import { unreachableObjectStats } from "../../utils/repoClean"
import { fmtTemplate } from "../../utils/i18nFormat"

const props = defineProps<{
  i18n: Record<string, any>
  /** 体检结果（null = 未扫描或扫描失败） */
  result: RepoScanResult | null
  scanning: boolean
  /** 是否已跑过体检（成功或失败都算；派生自 result/scanError，见父组件） */
  hasRun: boolean
  /** 扫描失败原因（空串 = 无失败） */
  scanError: string
}>()

/** 不可达对象构成（objectCount - reachableObjectCount；未扫描/alternates 克隆都会被归一成 0） */
const unreachable = computed(() => unreachableObjectStats(props.result))

/**
 * 总览卡片：打包体积 / 对象总数 / 超阈值大文件数 / 超阈值共占体积（+ 有旧历史时补不可达对象）。
 *
 * 第 3、4 张拆开是有意的：原实现把累计体积塞进第 3 张卡的 label tooltip，
 * 而「7 个超阈值文件」到底是 7×11MB（可忽略）还是 7×500MB（该清了）取决于体积 ——
 * 这是决定是否清理的主数据，必须直接可见（故用 sub 副值行而非 hint）。
 *
 * 第 5 张只在不可达对象 > 0 时出现：正常仓库不因这条口径补丁改变布局。
 */
const overviewCards = computed<StatCardItem[]>(() => {
  const r = props.result
  if (!r) return []
  const hasOversized = r.oversizedCount > 0
  const cards: StatCardItem[] = [
    {
      key: "packSize",
      value: formatBytes(r.packSize, 1),
      label: props.i18n.repoCleanPackSize,
      // 悬停解释口径：打包体积不等于列表文件体积之和
      hint: props.i18n.repoCleanHelpPackSize,
    },
    { key: "objectCount", value: r.objectCount, label: props.i18n.repoCleanObjectCount },
    {
      key: "oversizedCount",
      value: r.oversizedCount,
      label: props.i18n.repoCleanOversized,
      cls: hasOversized ? "gp-statgrid-card--danger" : "gp-statgrid-card--muted",
    },
    {
      key: "oversizedBytes",
      value: formatBytes(r.oversizedBytes, 1),
      label: props.i18n.repoCleanOversizedBytes,
      cls: hasOversized ? "gp-statgrid-card--danger" : "gp-statgrid-card--muted",
      // 占打包体积的比例：直观回答"清理能省多少"
      sub: r.packSize > 0
        ? `${Math.round((r.oversizedBytes / r.packSize) * 100)}% ${props.i18n.repoCleanOfPackSize}`
        : "",
    },
  ]
  if (unreachable.value.count > 0) {
    cards.push({
      key: "unreachableObjects",
      value: unreachable.value.count,
      label: props.i18n.repoCleanOrphanObjects,
      cls: "gp-statgrid-card--muted",
      sub: fmtTemplate(String(props.i18n.repoCleanOrphanShare ?? ""), unreachable.value.sharePct),
      hint: props.i18n.repoCleanOrphanTip,
    })
  }
  return cards
})
</script>

<style lang="scss">
@use "../../styles/RepoCleanSummary.scss";
</style>
