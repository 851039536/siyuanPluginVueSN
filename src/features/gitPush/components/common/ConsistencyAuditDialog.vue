<!-- 远程与本地一致性分析弹窗：批量比对所有项目各本地分支与各远程分支（存在性/领先/落后/分叉），支持先 fetch --prune -->
<template>
  <Transition name="gp-dialog-fade">
    <div
      ref="rootRef"
      tabindex="-1"
      class="gca-mask"
      @keydown.escape="emit('close')"
      @click.self="emit('close')"
    >
      <div class="gca-dialog">
        <!-- 头部：标题 + 关闭 -->
        <div class="gca-header">
          <span class="gca-title">{{ i18n.consistencyTitle }}</span>
          <button
            class="gca-close"
            :title="i18n.close"
            @click="emit('close')"
          >
            <Icon icon="mdi:close" />
          </button>
        </div>

        <!-- 工具栏：项目数量选择 + fetch 开关 + 仅显示问题开关 + 分析按钮 -->
        <div class="gca-toolbar">
          <!-- 选择框："全部项目/10/20/30/50/100"（本次分析的项目数量上限）；共享 Select（纯受控 ⇒ 显式回写） -->
          <Select
            class="gca-limit-select-field"
            :model-value="String(projectLimit)"
            :options="limitOptions"
            size="xsmall"
            :disabled="analyzing"
            :aria-label="i18n.consistencyProjectLimitTitle"
            @update:model-value="onLimitChange"
          />
          <!-- 开关："分析前先 fetch 远程"（悬停提示解释 fetch 含义与开关影响） -->
          <label
            class="gca-switch-item"
            :title="i18n.consistencyFetchFirstTip"
          >
            <SiSwitch
              v-model="fetchFirst"
              size="xsmall"
              :disabled="analyzing"
            />
            <span>{{ i18n.consistencyFetchFirst }}</span>
          </label>
          <!-- 开关："仅显示问题" -->
          <label class="gca-switch-item">
            <SiSwitch
              v-model="issueOnly"
              size="xsmall"
            />
            <span>{{ i18n.consistencyIssueOnly }}</span>
          </label>
          <!-- 按钮："开始分析"/"重新分析"（分析中转圈禁用） -->
          <button
            class="vp-btn vp-btn--primary vp-btn--sm gca-run-btn"
            :disabled="analyzing"
            @click="runAudit"
          >
            <Icon
              :icon="analyzing ? 'mdi:loading' : 'mdi:magnify-scan'"
              height="12"
              :class="{ 'gca-spin': analyzing }"
            />
            <span>{{ analyzed ? i18n.consistencyRerun : i18n.consistencyRun }}</span>
          </button>
        </div>

        <!-- 未分析提示 -->
        <div
          v-if="!analyzed && !analyzing"
          class="gca-hint"
        >
          {{ i18n.consistencyHint }}
        </div>

        <!-- 分析中进度："分析中… 12/34" -->
        <div
          v-else-if="analyzing"
          class="gca-progress"
        >
          <Icon
            icon="mdi:loading"
            height="12"
            class="gca-spin"
          />
          <span>{{ i18n.consistencyAnalyzing }} {{ progress.done }}/{{ progress.total }}</span>
        </div>

        <template v-else>
          <!-- 上次分析时间（缓存恢复或分析完成后显示，悬停显示绝对时间） -->
          <div
            v-if="analyzedAt"
            class="gca-analyzed-at"
            :title="formatDateTime(analyzedAt)"
          >
            <Icon
              icon="mdi:history"
              height="12"
            />
            <!-- 文案："上次分析：{0}分钟前"（相对时间，解析失败回退绝对时间） -->
            <span>{{ i18n.analysisLastRun.replace("{0}", relativeTime(analyzedAt, i18n) || formatDateTime(analyzedAt)) }}</span>
          </div>
          <!-- 暂无项目空态 -->
          <div
            v-if="projectCount === 0"
            class="gca-hint"
          >
            {{ i18n.consistencyNoProjects }}
          </div>
          <!-- 全部一致空态 -->
          <div
            v-else-if="displayRows.length === 0"
            class="gca-all-clear"
          >
            <Icon
              icon="mdi:check-all"
              height="12"
            />
            <span>{{ i18n.consistencyAllClear }}</span>
          </div>
          <!-- 结果区：七态汇总 chips + 项目分组表格 -->
          <template v-else>
            <div class="gca-summary">
              <div
                v-for="chip in SUMMARY_CHIPS"
                :key="chip.state"
                class="gca-chip"
                :class="`gca-chip--${chip.state}`"
                :title="i18n[chip.labelKey]"
              >
                <Icon
                  :icon="chip.icon"
                  height="12"
                />
                <span>{{ summary[chip.state] }}</span>
              </div>
            </div>
            <div class="gca-results">
              <div
                v-for="row in displayRows"
                :key="row.id"
                class="gca-project"
              >
                <!-- 项目头行（点击跳转项目卡片） -->
                <div
                  class="gca-project-head"
                  :title="row.path"
                  @click="emit('viewProject', row.id)"
                >
                  <Icon
                    icon="mdi:chevron-right"
                    height="12"
                  />
                  <span class="gca-project-name">{{ row.name }}</span>
                  <!-- 项目级问题徽章："路径无效或检测失败"/"未配置远程"/"空仓库或无分支" -->
                  <span
                    v-if="row.error"
                    class="gca-badge gca-badge--error"
                  >{{ i18n.consistencyStateError }}</span>
                  <span
                    v-if="row.noRemote"
                    class="gca-badge gca-badge--warn"
                  >{{ i18n.consistencyNoRemote }}</span>
                  <span
                    v-if="row.noBranches"
                    class="gca-badge gca-badge--warn"
                  >{{ i18n.consistencyNoBranches }}</span>
                  <!-- fetch 失败徽章（tooltip 列出各远程失败原因） -->
                  <span
                    v-if="fetchErrorTitles[row.id]"
                    class="gca-badge gca-badge--warn"
                    :title="fetchErrorTitles[row.id]"
                  >{{ i18n.consistencyFetchFailed }}</span>
                </div>
                <!-- 分支比对表 -->
                <div
                  v-if="row.branches.length > 0"
                  class="gca-table"
                >
                  <div class="gca-tr gca-tr--head">
                    <!-- 表头："分支" -->
                    <span class="gca-td gca-td--branch">{{ i18n.consistencyColBranch }}</span>
                    <!-- 表头："远程" -->
                    <span class="gca-td gca-td--remote">{{ i18n.consistencyColRemote }}</span>
                    <!-- 表头："状态" -->
                    <span class="gca-td gca-td--state">{{ i18n.consistencyColStatus }}</span>
                    <!-- 表头："领先/落后" -->
                    <span class="gca-td gca-td--diff">{{ i18n.consistencyColDiff }}</span>
                  </div>
                  <div
                    v-for="(b, bi) in row.branches"
                    :key="`${b.remote}/${b.branch}/${bi}`"
                    class="gca-tr"
                  >
                    <span class="gca-td gca-td--branch">
                      {{ b.branch }}
                      <!-- 当前分支标记 -->
                      <Icon
                        v-if="b.current"
                        icon="mdi:circle-medium"
                        height="12"
                        class="gca-current-dot"
                        :title="i18n.consistencyCurrentBranch"
                      />
                    </span>
                    <span class="gca-td gca-td--remote">{{ b.remote }}</span>
                    <span class="gca-td gca-td--state">
                      <Icon
                        :icon="STATE_META[b.state].icon"
                        height="12"
                        :class="`gca-state--${b.state}`"
                      />
                      <span>{{ i18n[STATE_META[b.state].labelKey] }}</span>
                    </span>
                    <span class="gca-td gca-td--diff">{{ diffText(b) }}</span>
                  </div>
                </div>
              </div>
            </div>
          </template>
        </template>

        <!-- 底部操作栏 -->
        <div class="gca-footer">
          <button
            class="vp-btn vp-btn--ghost vp-btn--sm"
            @click="emit('close')"
          >{{ i18n.close }}</button>
        </div>
      </div>
    </div>
  </Transition>
</template>

<script setup lang="ts">
import type {
  ConsistencyBranchRow,
  ConsistencyState,
  GitPushManager,
  ProjectLimit,
  ProjectQueryScheduler,
} from "../../types"
import { Icon } from "@iconify/vue"
import { computed } from "vue"
import Select from "@/components/Select.vue"
import SiSwitch from "@/components/Switch.vue"
import { useConsistencyAudit } from "../../composables/useConsistencyAudit"
import { useDialogKeyboard } from "../../composables/useDialogKeyboard"
import { PROJECT_LIMIT_OPTIONS } from "../../types"
import {
  formatDateTime,
  relativeTime,
} from "../../utils"

const props = defineProps<{
  i18n: Record<string, any>
  manager: GitPushManager
  /** 可选：分析内直接 fetch 后发布 remoteRefs 变化并重算共享状态 */
  scheduler: ProjectQueryScheduler
}>()

const emit = defineEmits<{
  close: []
  viewProject: [projectId: string]
}>()

const {
  displayRows,
  analyzing,
  analyzed,
  analyzedAt,
  fetchFirst,
  projectLimit,
  issueOnly,
  progress,
  projectCount,
  summary,
  runAudit,
} = useConsistencyAudit(props.manager, props.scheduler)

/** 选项显示文案："all" 显示"全部项目"，数字直显 */
function limitLabel(opt: ProjectLimit): string {
  return opt === "all" ? props.i18n.consistencyProjectsAll : String(opt)
}

/** 选择框变更：映射回 "all" | number */
function onLimitChange(value: string | number | boolean | null) {
  const v = value === null ? "all" : String(value)
  projectLimit.value = v === "all" ? "all" : Number(v)
}

/** 项目数量上限选项（值统一为字符串，与 projectLimit 的 "all" | number 契约对应） */
const limitOptions = computed(() =>
  PROJECT_LIMIT_OPTIONS.map((opt) => ({
    value: String(opt),
    label: limitLabel(opt),
  })),
)

// 七态图标 + 文案键（cls 对应 gca-chip--*/gca-state--* 修饰类）
const STATE_META: Record<ConsistencyState, { icon: string, labelKey: string }> = {
  synced: {
    icon: "mdi:check-circle-outline",
    labelKey: "consistencySynced",
  },
  ahead: {
    icon: "mdi:arrow-up",
    labelKey: "consistencyAhead",
  },
  behind: {
    icon: "mdi:arrow-down",
    labelKey: "consistencyBehind",
  },
  diverged: {
    icon: "mdi:call-split",
    labelKey: "consistencyDiverged",
  },
  localOnly: {
    icon: "mdi:laptop",
    labelKey: "consistencyLocalOnly",
  },
  remoteOnly: {
    icon: "mdi:cloud-outline",
    labelKey: "consistencyRemoteOnly",
  },
  error: {
    icon: "mdi:alert-circle-outline",
    labelKey: "consistencyStateError",
  },
}

// 汇总 chips（键序 = 定义序，从 STATE_META 派生避免逐项复制）
const SUMMARY_CHIPS = (Object.keys(STATE_META) as ConsistencyState[])
  .map((state) => ({
    state,
    ...STATE_META[state],
  }))

/** 领先/落后列文案（synced/localOnly/remoteOnly/error 显示 "-"） */
function diffText(b: ConsistencyBranchRow): string {
  if (b.state === "ahead") { return props.i18n.consistencyAheadCount.replace("{0}", String(b.ahead)) }
  if (b.state === "behind") { return props.i18n.consistencyBehindCount.replace("{0}", String(b.behind)) }
  if (b.state === "diverged") {
    return `${props.i18n.consistencyAheadCount.replace("{0}", String(b.ahead))} / ${props.i18n.consistencyBehindCount.replace("{0}", String(b.behind))}`
  }
  return "-"
}

/** 各项目 fetch 失败 tooltip（"远程名: 错误信息" 多行；computed 缓存避免模板重复调用） */
const fetchErrorTitles = computed<Record<string, string>>(() => {
  const map: Record<string, string> = {}
  for (const row of displayRows.value) {
    const entries = Object.entries(row.fetchErrors)
    if (entries.length > 0) {
      map[row.id] = entries.map(([remote, msg]) => `${remote}: ${msg}`).join("\n")
    }
  }
  return map
})

// ⚠️ `rootRef` 必须保留为本地绑定：模板 `ref="rootRef"` 依赖它把根节点交给 composable 聚焦。
// TS 看不到「模板里的使用」，故以 void 显式消费，避免 noUnusedLocals 误判（下同各弹窗）。
const { rootRef } = useDialogKeyboard()
void rootRef
</script>

<style lang="scss">
@use "../../styles/ConsistencyAuditDialog.scss";
</style>
