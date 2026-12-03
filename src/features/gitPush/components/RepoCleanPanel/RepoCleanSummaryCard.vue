<!-- gitPush 仓库清理右栏概览：可清理范围 + BFG 风险提示（动作统一在顶部操作条，本卡不放按钮避免重复 CTA） -->
<template>
  <div class="grcp-summary">
    <!-- 标题："历史清理（BFG）" -->
    <div class="grcp-summary-title">
      <Icon
        icon="mdi:broom"
        height="12"
      />
      <span>{{ i18n.bfgTitle }}</span>
    </div>

    <!-- 已体检：超阈值范围三行（数量 / 累计体积 / 占打包比例） -->
    <div
      v-if="result"
      class="grcp-summary-rows"
    >
      <div class="grcp-summary-row">
        <span class="grcp-summary-label">{{ i18n.repoCleanOversized }}</span>
        <span
          class="grcp-summary-value"
          :class="{ 'is-danger': result.oversizedCount > 0 }"
        >{{ result.oversizedCount }}</span>
      </div>
      <div class="grcp-summary-row">
        <span class="grcp-summary-label">{{ i18n.repoCleanOversizedBytes }}</span>
        <span
          class="grcp-summary-value"
          :class="{ 'is-danger': result.oversizedCount > 0 }"
        >{{ formatBytes(result.oversizedBytes, 1) }}</span>
      </div>
      <div class="grcp-summary-row">
        <span class="grcp-summary-label">{{ i18n.repoCleanOfPackSize }}</span>
        <span class="grcp-summary-value">{{ shareOfPack }}</span>
      </div>
    </div>

    <!-- 未体检：复用「尚未扫描」文案（主操作仍在顶部操作条，可直接开始体检或清理） -->
    <p
      v-else
      class="grcp-summary-empty"
    >{{ i18n.repoCleanNotRun }}</p>

    <!-- 风险清单：复用向导里的既有提示，避免同一件事两套说法 -->
    <ul class="grcp-summary-risks">
      <li
        v-for="tip in riskTips"
        :key="tip"
      >
        <Icon
          icon="mdi:information-outline"
          height="12"
        />
        <span>{{ tip }}</span>
      </li>
    </ul>
  </div>
</template>

<script setup lang="ts">
// gitPush 仓库清理右栏概览（纯展示：结果口径与指标卡一致，风险文案复用向导）
import type { RepoScanResult } from "../../types"
import { computed } from "vue"
import { Icon } from "@iconify/vue"
import { formatBytes } from "@/utils/format"

const props = defineProps<{
  i18n: Record<string, any>
  /** 体检结果（null = 尚未体检或扫描失败） */
  result: RepoScanResult | null
}>()

/** 超阈值文件占打包体积的比例（与总览指标卡同一口径） */
const shareOfPack = computed(() => {
  const r = props.result
  if (!r || r.packSize <= 0) return "—"
  return `${Math.round((r.oversizedBytes / r.packSize) * 100)}%`
})

/** 风险提示（文案复用 BFG 向导的既有三条：重写历史 / HEAD 保护 / 远端需强推） */
const riskTips = computed(() => [
  String(props.i18n.bfgWarnDestructive ?? ""),
  String(props.i18n.bfgWarnHeadProtected ?? ""),
  String(props.i18n.bfgWarnForcePushAfter ?? ""),
])
</script>
