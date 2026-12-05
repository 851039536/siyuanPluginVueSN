<!-- gitPush BFG 历史清理向导弹窗（自包含：策略表单 → 前置检查 → 执行 → 结果，调 manager 完成 CRUD） -->
<template>
  <Teleport to="body">
    <div
      class="gp-mask"
      @click.self="onMaskClick"
    >
      <div class="gp-dialog grcp-wizard">
        <div class="gp-dialog-header">
          <!-- 弹窗标题："历史清理（BFG）" -->
          <span class="gp-dialog-title">{{ i18n.bfgTitle }}</span>
          <Button
            variant="ghost"
            size="xsmall"
            dense
            icon="close"
            :disabled="running"
            :aria-label="i18n.close"
            @click="$emit('close', bfgCompleted)"
          />
        </div>

        <div class="gp-dialog-body">
          <!-- ── 阶段 1：策略表单 ── -->
          <template v-if="phase === 'plan'">
            <!-- 项目信息 -->
            <div class="grcp-wizard-meta">
              <span class="grcp-wizard-project">{{ project.name }}</span>
              <Icon
                icon="mdi:shield-lock-outline"
                height="12"
              />
            </div>

            <!-- 清理策略 -->
            <div class="grcp-wizard-block">
              <!-- 区块标签："清理策略" -->
              <label class="gp-label">{{ i18n.bfgStrategy }}</label>

              <!-- 预填删除：说明「按文件名」匹配与同名连带删除（单文件 / 批量两种提示） -->
              <template v-if="presetPaths.length > 0">
                <div
                  class="grcp-wizard-note"
                  :title="presetPaths.join('\n')"
                >
                  <Icon
                    icon="mdi:file-remove-outline"
                    height="12"
                  />
                  <span
                    v-if="presetPaths.length > 1"
                    class="grcp-backup-path"
                  >{{ fmt(i18n.bfgPresetDeleteHintMulti, presetGlobCount, presetPathsSample) }}</span>
                  <span
                    v-else
                    class="grcp-backup-path"
                  >{{ fmt(i18n.bfgPresetDeleteHint, presetFileName, presetPaths[0]) }}</span>
                </div>
                <div
                  v-if="preset?.fromInHead"
                  class="grcp-wizard-warning grcp-wizard-warning--danger"
                >
                  <Icon
                    icon="mdi:alert-circle-outline"
                    height="12"
                  />
                  <span>{{ i18n.bfgPresetInHead }}</span>
                </div>
              </template>

              <!-- 敏感信息扫描带入的规则：只展示脱敏摘要；原文只在 preset 里，执行时才进临时文件 -->
              <div
                v-if="secretSummary"
                class="grcp-wizard-block"
              >
                <label class="gp-label">{{ i18n.bfgSecretRulesTitle }}</label>
                <div class="grcp-wizard-note">
                  <Icon
                    icon="mdi:shield-key"
                    height="12"
                  />
                  <span>{{ fmt(i18n.bfgSecretRulesSummary, secretSummary.total, secretSummary.replaceCount, secretSummary.deleteCount) }}</span>
                </div>
                <div class="grcp-wizard-note">
                  <Icon
                    icon="mdi:lock-outline"
                    height="12"
                  />
                  <span class="grcp-backup-path">{{ secretSamplesText }}</span>
                </div>
                <p class="grcp-wizard-recommend-hint">
                  {{ i18n.bfgSecretRulesNote }}
                </p>
                <div class="grcp-wizard-warning grcp-wizard-warning--danger">
                  <Icon
                    icon="mdi:alert-circle-outline"
                    height="12"
                  />
                  <span>{{ i18n.bfgSecretWarnRotate }}</span>
                </div>
                <div
                  v-if="secretSummary.inHeadCount > 0"
                  class="grcp-wizard-warning grcp-wizard-warning--danger"
                >
                  <Icon
                    icon="mdi:alert-circle-outline"
                    height="12"
                  />
                  <span>{{ fmt(i18n.bfgSecretWarnInHead, secretSummary.inHeadCount) }}</span>
                </div>
                <div
                  v-if="secretSummary.deleteCount > 0"
                  class="grcp-wizard-warning"
                >
                  <Icon
                    icon="mdi:alert-circle-outline"
                    height="12"
                  />
                  <span>{{ i18n.bfgSecretWarnDeleteByName }}</span>
                </div>
              </div>

              <!-- 推荐计划：按体积清理（默认项，覆盖最常见的「把所有大文件清掉」） -->
              <div class="grcp-wizard-recommend">
                <div class="grcp-wizard-recommend-title">
                  <Icon
                    icon="mdi:star-outline"
                    height="12"
                  />
                  <span>{{ i18n.bfgRecommendTitle }}</span>
                </div>
                <!-- 大文件阈值 -->
                <div class="grcp-wizard-field grcp-wizard-field--inline">
                  <!-- 字段标签："清理大于此体积的文件" -->
                  <span class="grcp-wizard-field-label">{{ i18n.bfgStripBigger }}</span>
                  <Select
                    v-model="stripMb"
                    class="grcp-wizard-select"
                    size="small"
                    :options="stripOptions"
                  />
                </div>
                <p
                  v-if="scanResult"
                  class="grcp-wizard-recommend-hint"
                >{{ fmt(i18n.bfgRecommendHint, thresholdMb, scanResult.oversizedCount, formatBytes(scanResult.oversizedBytes, 1)) }}</p>
              </div>

              <!-- 高级规则：默认折叠，展开后才显示手写 glob / 文本替换 -->
              <button
                type="button"
                class="grcp-wizard-advanced-toggle"
                @click="showAdvanced = !showAdvanced"
              >
                <Icon
                  :icon="showAdvanced ? 'mdi:chevron-up' : 'mdi:chevron-down'"
                  height="12"
                />
                <span>{{ i18n.bfgAdvancedToggle }}</span>
              </button>

              <template v-if="showAdvanced">
                <!-- 删除文件 glob（逗号分隔） -->
                <div class="grcp-wizard-field">
                  <!-- 字段标签："按名称删除文件（逗号分隔 glob，如 id_rsa, *.log）" -->
                  <span class="grcp-wizard-field-label">{{ i18n.bfgDeleteFiles }}</span>
                  <Input
                    v-model="deleteFiles"
                    size="small"
                    :placeholder="i18n.bfgDeleteFilesPlaceholder"
                  />
                </div>

                <!-- 删除文件夹 glob（逗号分隔） -->
                <div class="grcp-wizard-field">
                  <!-- 字段标签："按名称删除文件夹（逗号分隔 glob，如 .svn, node_modules）" -->
                  <span class="grcp-wizard-field-label">{{ i18n.bfgDeleteFolders }}</span>
                  <Input
                    v-model="deleteFolders"
                    size="small"
                    :placeholder="i18n.bfgDeleteFoldersPlaceholder"
                  />
                </div>

                <!-- 敏感文本替换规则（每行一条） -->
                <div class="grcp-wizard-field">
                  <!-- 字段标签："敏感文本替换规则（每行一条，支持 原文==>替换值 与 regex: 前缀）" -->
                  <span class="grcp-wizard-field-label">{{ i18n.bfgReplaceRules }}</span>
                  <textarea
                    v-model="replaceText"
                    class="grcp-wizard-textarea"
                    rows="4"
                    :placeholder="i18n.bfgReplaceRulesPlaceholder"
                  />
                </div>
              </template>
            </div>

            <!-- 策略为空提示 -->
            <div
              v-if="!hasAnyStrategy"
              class="grcp-wizard-warning"
            >
              <Icon icon="mdi:alert-circle-outline" height="12" />
              <span>{{ i18n.bfgEmptyPlan }}</span>
            </div>
          </template>

          <!-- ── 阶段 2：前置检查 ── -->
          <template v-else-if="phase === 'check'">
            <div class="grcp-wizard-block">
              <!-- 区块标签："执行前检查" -->
              <label class="gp-label">{{ i18n.bfgChecks }}</label>
              <div class="grcp-check-list">
                <div
                  v-for="item in checkItems"
                  :key="item.key"
                  class="grcp-check-item"
                >
                  <Icon
                    :icon="item.ok ? 'mdi:check-circle-outline' : 'mdi:close-circle-outline'"
                    height="12"
                    :class="item.ok ? 'grcp-check-ok' : 'grcp-check-fail'"
                  />
                  <span>{{ item.label }}</span>
                  <!-- jar 缺失时内联下载按钮 -->
                  <Button
                    v-if="item.key === 'jar' && !item.ok && !jarDownloading"
                    variant="ghost"
                    size="xsmall"
                    dense
                    icon="downloadOutline"
                    @click="downloadJar"
                  >
                    <!-- 按钮文案："下载" -->
                    {{ i18n.bfgDownloadJar }}
                  </Button>
                  <span
                    v-if="item.key === 'jar' && jarDownloading"
                    class="grcp-check-progress"
                  >{{ jarProgress }}%</span>
                </div>
              </div>
            </div>

            <!-- 破坏性警告 -->
            <div class="grcp-wizard-warning grcp-wizard-warning--danger">
              <Icon icon="mdi:alert-circle-outline" height="12" />
              <span>{{ i18n.bfgWarnDestructive }}</span>
            </div>
            <div class="grcp-wizard-warning">
              <Icon icon="mdi:shield-lock-outline" height="12" />
              <span>{{ i18n.bfgWarnHeadProtected }}</span>
            </div>
          </template>

          <!-- ── 阶段 3：执行中 ── -->
          <template v-else-if="phase === 'running'">
            <!-- 五步步骤条 -->
            <div class="grcp-steps">
              <div
                v-for="(step, i) in REPO_CLEAN_STEPS"
                :key="step.key"
                class="grcp-step"
                :class="{ 'is-active': i === stepIndex, 'is-done': i < stepIndex }"
              >
                <Icon
                  :icon="i < stepIndex ? 'mdi:check-circle-outline' : 'mdi:circle-outline'"
                  height="12"
                />
                <!-- 步骤名："备份/镜像克隆/BFG 重写/压缩/回写" -->
                <span>{{ i18n[step.labelKey] }}</span>
              </div>
            </div>
            <!-- 实时日志 -->
            <CloneLogPanel
              :lines="log.lines.value"
              :running="true"
              :i18n="i18n"
            />
          </template>

          <!-- ── 阶段 4：结果 ── -->
          <template v-else>
            <!-- 前后体积对比（共享 StatCardGrid，消除手写 .grcp-result-card 重复） -->
            <StatCardGrid
              :min-width="90"
              :cards="resultCards"
            />

            <!-- 本地/远端两态：BFG 只重写本地，远端是否覆盖必须单独强推（原实现没有这个状态位，最容易被误解为「清理完了」） -->
            <div class="grcp-state-bar">
              <span class="grcp-state grcp-state--ok">
                <Icon icon="mdi:check-circle-outline" height="12" />
                <span>{{ i18n.bfgLocalStateDone }}</span>
              </span>
              <span
                class="grcp-state"
                :class="!hasAnyRemote ? 'grcp-state--muted' : remoteCovered ? 'grcp-state--ok' : 'grcp-state--warn'"
              >
                <Icon
                  :icon="!hasAnyRemote ? 'mdi:cloud-outline' : remoteCovered ? 'mdi:check-circle-outline' : 'mdi:alert-circle-outline'"
                  height="12"
                />
                <span>{{ !hasAnyRemote ? i18n.bfgRemoteStateNoRemote : remoteCovered ? i18n.bfgRemoteStateDone : i18n.bfgRemoteStatePending }}</span>
              </span>
            </div>

            <!-- 敏感信息清理后的硬性提醒：清理不等于吊销，必须让旧密钥失效 -->
            <div
              v-if="secretSummary"
              class="grcp-wizard-note"
            >
              <Icon
                icon="mdi:shield-key"
                height="12"
              />
              <span>{{ fmt(i18n.bfgSecretResultHint, secretSummary.total) }}</span>
            </div>

            <!-- 强推覆盖不到的范围：其它本地分支 / 标签（数字来自真实 git 引用） -->
            <div
              v-if="hasAnyRemote && !remoteCovered && refCoverage"
              class="grcp-wizard-note"
            >
              <Icon icon="mdi:alert-circle-outline" height="12" />
              <span>{{ fmt(i18n.bfgUncoveredRefs, refCoverage.otherBranches, refCoverage.tags) }}</span>
            </div>
            <div
              v-if="hasAnyRemote && !remoteCovered"
              class="grcp-wizard-note"
            >
              <Icon icon="mdi:alert-circle-outline" height="12" />
              <span>{{ i18n.bfgRemoteTagHint }}</span>
            </div>

            <!-- 备份路径（中性信息：已安全备份。bundle 在应用数据目录，不在 .git 内） -->
            <div
              class="grcp-wizard-note"
              :title="resultData?.backupPath"
            >
              <Icon icon="mdi:content-save-edit-outline" height="12" />
              <span class="grcp-backup-path">{{ i18n.bfgBackupPath }}: {{ resultData?.backupPath }}</span>
              <Button
                v-if="resultData?.backupPath"
                variant="ghost"
                size="xsmall"
                dense
                icon="folderOpen"
                @click="openBackupLocation"
              >{{ i18n.bfgOpenBackupDir }}</Button>
            </div>

            <!-- HEAD 保护复查：BFG 默认保护最新提交，目标文件若还在 HEAD 里就压根没被清 -->
            <div
              v-if="headResidue"
              class="grcp-wizard-warning grcp-wizard-warning--danger"
              :title="headResidue.sample.join('\n')"
            >
              <Icon icon="mdi:alert-circle-outline" height="12" />
              <span>{{ fmt(i18n.bfgHeadResidueWarn, headResidue.count) }}</span>
            </div>

            <!-- BFG 内部报错（对象写盘失败等）：BFG 退出码仍为 0，必须显式提示重跑 -->
            <div
              v-if="resultData?.warnings"
              class="grcp-wizard-warning grcp-wizard-warning--danger"
              :title="resultData.warnings.sample.join('\n')"
            >
              <Icon icon="mdi:alert-circle-outline" height="12" />
              <span>{{ fmt(i18n.bfgOutputWarn, resultData.warnings.count) }}</span>
            </div>

            <!-- 强推逐平台结果（替换原先「结果见上方提示」这句指向不存在内容的话） -->
            <div
              v-if="pushResults.length > 0"
              class="grcp-push-results"
            >
              <div class="grcp-push-title">{{ i18n.bfgPushResultTitle }}</div>
              <div
                v-for="row in pushResults"
                :key="row.key"
                class="grcp-push-row"
                :class="{ 'is-failed': !row.ok && !row.skipped, 'is-skipped': row.skipped }"
              >
                <span class="grcp-push-platform">{{ row.label }}</span>
                <span class="grcp-push-status">{{ pushStatusText(row) }}</span>
              </div>
            </div>

            <!-- 强推提示（仅在配置了远程且尚未覆盖时出现） -->
            <div
              v-if="hasAnyRemote && !remoteCovered"
              class="grcp-wizard-warning grcp-wizard-warning--danger"
            >
              <Icon icon="mdi:alert-circle-outline" height="12" />
              <span>{{ i18n.bfgWarnForcePushAfter }}</span>
            </div>

            <!-- 执行/收尾实时日志（保留清理过程输出，收尾 fetch/gc 追加显示） -->
            <CloneLogPanel
              :lines="log.lines.value"
              :running="finalizing"
              :i18n="i18n"
              @clear="log.clear"
            />
          </template>
        </div>

        <div class="gp-dialog-footer">
          <!-- 底部提示（结果阶段显示各阶段耗时） -->
          <span class="grcp-wizard-hint">{{ footerHint }}</span>
          <div class="gp-grow" />

          <!-- 阶段 1：下一步 -->
          <Button
            v-if="phase === 'plan'"
            variant="primary"
            size="xsmall"
            dense
            :disabled="!hasAnyStrategy"
            @click="goCheck"
          >
            <!-- 按钮文案："下一步" -->
            {{ i18n.bfgNext }}
          </Button>

          <!-- 阶段 2：返回 + 开始清理（红色危险按钮） -->
          <template v-if="phase === 'check'">
            <Button
              variant="ghost"
              size="xsmall"
              dense
              @click="phase = 'plan'"
            >
              <!-- 按钮文案："返回" -->
              {{ i18n.bfgBack }}
            </Button>
            <Button
              variant="danger"
              size="xsmall"
              dense
              icon="databaseRemoveOutline"
              :disabled="!allChecksOk || running"
              @click="startClean"
            >
              <!-- 按钮文案："开始清理" -->
              {{ i18n.bfgStart }}
            </Button>
          </template>

          <!-- 阶段 4：强推远端 + 完成（loading 承担转圈与禁用，保宽且自动禁用） -->
          <template v-if="phase === 'result'">
            <Button
              variant="ghost"
              size="xsmall"
              dense
              icon="cloudUpload"
              :loading="forcePushing || finalizing"
              :disabled="forcePushing || finalizing"
              @click="forcePush"
            >
              <!-- 按钮文案："强推远端"/"收尾中…" -->
              {{ finalizing ? i18n.bfgFinalizingBtn : i18n.bfgForcePush }}
            </Button>
            <Button
              variant="primary"
              size="xsmall"
              dense
              :disabled="forcePushing || finalizing"
              @click="onDoneClick"
            >
              <!-- 按钮文案："完成" -->
              {{ i18n.bfgDone }}
            </Button>
          </template>
        </div>
      </div>
    </div>

    <!-- 未强推就点「完成」时的二次确认（远端仍是旧历史，协作者仍能克隆到被清理内容） -->
    <ConfirmDialog
      :visible="genericConfirm.visible"
      :header="genericConfirm.title"
      :message="genericConfirm.message"
      :accept-label="genericConfirm.confirmText"
      :reject-label="i18n.cancel"
      @confirm="doGenericConfirm"
      @cancel="cancelGenericConfirm"
    />
  </Teleport>
</template>

<script setup lang="ts">
// gitPush BFG 历史清理向导弹窗（策略表单 → 前置检查 → 执行 → 结果，自包含调 manager）
import type { GitProject, BfgCleanPlan, BfgCleanResult, BfgPreflight, BfgRefCoverage, BfgHeadResidue, RepoCleanWizardPreset, RepoScanResult } from "../../types"
import type { GitPushManager } from "../../GitPushManager"
import type { StatCardItem } from "../common/StatCardGrid.vue"
import { Icon } from "@iconify/vue"
import { computed, ref } from "vue"
import { getErrorMessage } from "@/utils/stringUtils"
import { getNodeFsPathOs } from "@/utils/nodeModules"
import CloneLogPanel from "../common/CloneLogPanel.vue"
import Button from "@/components/Button.vue"
import ConfirmDialog from "@/components/ConfirmDialog.vue"
import Input from "@/components/Input.vue"
import Select from "@/components/Select.vue"
import StatCardGrid from "../common/StatCardGrid.vue"
import { formatBytes } from "@/utils/format"
import { PLATFORM_META } from "../../types"
import { useCloneLog } from "../../composables/useCloneLog"
import { useDialogClose } from "../../composables/useDialogClose"
import { useGenericConfirm } from "../../composables/useGenericConfirm"
import { fmtTemplate } from "../../utils/i18nFormat"
import { REPO_CLEAN_STEPS, thresholdOptionsOf } from "../../utils/repoClean"
import { resolveValidPath } from "../../utils/project"
import { openLocalPath, revealLocalPath } from "../../utils"

/** 清理阶段标识 */
type Phase = "plan" | "check" | "running" | "result"

const props = defineProps<{
  i18n: Record<string, any>
  manager: GitPushManager
  /** 目标项目（父面板已选中的当前项目） */
  project: GitProject
  /** 父面板当前阈值（默认选中项） */
  thresholdMb: number
  /** 打开时的预填参数（行内删除 / 推荐计划；null/缺省 = 默认阈值计划） */
  preset?: RepoCleanWizardPreset | null
  /** 父面板体检结果（推荐计划摘要用；null = 未体检） */
  scanResult?: RepoScanResult | null
}>()

const emit = defineEmits<{
  /** @param cleaned 本轮是否真的跑完过 BFG 本地重写（父面板据此决定要不要重扫） */
  close: [cleaned: boolean]
}>()

/** 当前阶段 */
const phase = ref<Phase>("plan")
/** 是否执行中（运行中禁用关闭/遮罩点击，防误触中断） */
const running = computed(() => phase.value === "running")

/**
 * 多设备兼容：BFG 全流程用本机实际存在的路径（主路径 → localPaths）。
 * 直接用 props.project.path 时，公司电脑主路径在本机会让 git spawn 报 ENOENT。
 */
const repoPath = computed(() => resolveValidPath(props.project))

// ── 策略表单状态 ──
// 预填优先级：调用方预设 > 父面板阈值。行内删除会显式传 stripBiggerThanMb=0（关闭阈值清理），
// 避免「只想删这一个」却顺带清掉其它大文件。
const stripMb = ref(props.preset?.stripBiggerThanMb ?? props.thresholdMb)
const deleteFiles = ref((props.preset?.deleteFileGlobs ?? []).join(", "))
const deleteFolders = ref("")
const replaceText = ref("")
/** 高级规则折叠：行内删除已预填文件名时默认展开，让用户看到将要执行的规则 */
const showAdvanced = ref(!!props.preset?.deleteFileGlobs?.length)

/** 行内删除来源文件名（仅用于提示文案；BFG 仍按文件名匹配） */
const presetFileName = computed(() => {
  const p = props.preset?.fromPath ?? ""
  const i = p.lastIndexOf("/")
  return i >= 0 ? p.slice(i + 1) : p
})

/** 预填删除的来源路径集合：批量（fromPaths）优先，其次单文件（fromPath） */
const presetPaths = computed<string[]>(() => {
  const paths = props.preset?.fromPaths
  if (paths && paths.length > 0) return paths
  return props.preset?.fromPath ? [props.preset.fromPath] : []
})
/** 批量提示用的去重 glob 数（与父面板合并后的规则数一致） */
const presetGlobCount = computed(() => new Set(props.preset?.deleteFileGlobs ?? []).size)
/** 批量提示的路径样例（前 3 条，避免长列表撑爆一行） */
const presetPathsSample = computed(() => presetPaths.value.slice(0, 3).join("、"))

/** 敏感信息扫描带入的替换规则（含明文；只并入 plan，不渲染） */
const presetSecretRules = computed(() => props.preset?.secretReplaceRules ?? [])
/** 敏感信息扫描摘要（界面只展示脱敏样例与计数） */
const secretSummary = computed(() => props.preset?.secretSummary ?? null)
/** 脱敏样例一行展示（最多 5 条，超出用省略号） */
const secretSamplesText = computed(() => {
  const summary = secretSummary.value
  if (!summary || summary.samples.length === 0) return ""
  const text = summary.samples.map((sample) => `${sample.label} · ${sample.masked}`).join("；")
  return summary.total > summary.samples.length ? `${text} …` : text
})

/** 大文件阈值选项（0 = 不启用；档位来自共享常量，历史值不在档位内时补一项） */
const stripOptions = computed(() => [
  { value: 0, label: props.i18n.bfgStripDisabled },
  ...thresholdOptionsOf(stripMb.value).map((mb) => ({ value: mb, label: `≥ ${mb} MB` })),
])

/** 拆分逗号分隔 glob（去空 + 去重） */
function parseGlobs(s: string): string[] {
  return [...new Set(s.split(/[,，]/).map((g) => g.trim()).filter(Boolean))]
}

/** 是否配置了至少一项策略（含敏感信息扫描带入的规则：此时阈值可能为 0） */
const hasAnyStrategy = computed(() =>
  stripMb.value > 0 || parseGlobs(deleteFiles.value).length > 0
  || parseGlobs(deleteFolders.value).length > 0 || replaceText.value.trim().length > 0
  || presetSecretRules.value.length > 0,
)

// ── 前置检查状态（与 cleanRepo 执行前的判定同源：都走 manager.preflightBfg）──
const preflight = ref<BfgPreflight | null>(null)
const jarDownloading = ref(false)
const jarProgress = ref(0)

/** 检查清单条目（key 对齐 i18n 键 bfgCheckWorkspace 等） */
const checkItems = computed(() => {
  const pre = preflight.value
  return [
    { key: "workspace", ok: !!pre && !pre.dirty, label: props.i18n.bfgCheckWorkspace },
    { key: "rebase", ok: !!pre && !pre.rebaseStuck, label: props.i18n.bfgCheckRebase },
    { key: "java", ok: pre?.javaOk ?? false, label: pre?.javaOk ? `${props.i18n.bfgCheckJava} (${pre.javaVersion})` : props.i18n.bfgCheckJava },
    { key: "jar", ok: pre?.jarOk ?? false, label: props.i18n.bfgCheckJar },
  ]
})

/** 检查项是否全部通过 */
const allChecksOk = computed(() => checkItems.value.every((c) => c.ok))

// ── 执行状态 ──
const log = useCloneLog()
const stepIndex = ref(0)
/** 清理结果 */
const resultData = ref<BfgCleanResult | null>(null)
/** 强推状态 */
const forcePushing = ref(false)
/** 收尾状态（强推后自动 fetch --prune + gc） */
const finalizing = ref(false)
/** 强推/下载错误提示 */
const actionError = ref("")
/** 本轮是否真的完成过本地重写（决定关闭后父面板是否重扫、以及关闭语义） */
const bfgCompleted = ref(false)
/** 远端是否已覆盖（强推成功且无失败平台；BFG 只重写本地，这个状态必须显式给出） */
const remoteCovered = ref(false)
/** 项目是否配置了任何远程（纯本地仓库不该出现「未推送」的警告与二次确认） */
const hasAnyRemote = computed(() =>
  !!(props.project.githubRemote || props.project.giteeRemote || props.project.giteaRemote || props.project.cnbRemote),
)
/** 强推逐平台结果（替换原先「结果见上方提示」的空白指向） */
const pushResults = ref<Array<{
  key: string
  label: string
  ok: boolean
  skipped: boolean
  canceled: boolean
  reason: string
}>>([])
/** 强推覆盖不到的本地引用（其它分支 / 标签） */
const refCoverage = ref<BfgRefCoverage | null>(null)
/** 目标文件是否仍在 HEAD（BFG 默认保护最新提交） */
const headResidue = ref<BfgHeadResidue | null>(null)

/** 通用确认弹窗（未强推就点「完成」时二次确认） */
const { genericConfirm, showConfirm, doGenericConfirm, cancelGenericConfirm } = useGenericConfirm()

/** i18n 模板填充（{0}/{1} 占位） */
function fmt(template: string, ...args: (string | number)[]): string {
  return fmtTemplate(template, ...args)
}

/** 清理前后体积对比卡（共享 StatCardGrid；清理后变小则标绿以突出收益） */
const resultCards = computed<StatCardItem[]>(() => {
  const before = resultData.value?.sizeBefore ?? 0
  const after = resultData.value?.sizeAfter ?? 0
  const shrunk = after < before
  return [
    { key: "before", value: formatBytes(before, 1), label: props.i18n.bfgResultBefore },
    {
      key: "after",
      value: formatBytes(after, 1),
      label: props.i18n.bfgResultAfter,
      valueCls: shrunk ? "gp-statgrid-value--add" : undefined,
      // 缩减量直接可见，免去用户心算差值
      sub: shrunk ? `−${formatBytes(before - after, 1)}` : "",
    },
  ]
})

/** 底部提示文案（结果阶段显示耗时，错误阶段显示错误） */
const footerHint = computed(() => {
  if (actionError.value) return actionError.value
  if (phase.value === "result" && resultData.value) {
    const total = Object.values(resultData.value.durations).reduce((a, b) => a + b, 0)
    return `${props.i18n.bfgDuration}: ${(total / 1000).toFixed(1)}s`
  }
  return props.i18n.bfgHintBackup
})

// Esc / 遮罩点击关闭统一走 useDialogClose（父层 v-if 控制挂载，挂载即可见；
// 清理执行中由 running 守卫忽略关闭；二次确认弹窗打开时同样不再响应，否则 Esc 会绕过确认
// 直接把向导关掉——ConfirmDialog 自己也监听 Esc，两层同时响应会一次关两个）
const dialogBusy = computed(() => running.value || genericConfirm.value.visible)
const { onMaskClick } = useDialogClose({
  onClose: () => emit("close", bfgCompleted.value),
  busy: dialogBusy,
})

/** 进入检查阶段：一次取齐工作区 / rebase / Java / jar 状态（与执行前判定同源） */
async function goCheck() {
  phase.value = "check"
  preflight.value = null
  try {
    preflight.value = await props.manager.preflightBfg(repoPath.value)
  } catch (e) {
    actionError.value = getErrorMessage(e)
  }
}

/** 下载 bfg.jar（进度回显） */
async function downloadJar() {
  jarDownloading.value = true
  jarProgress.value = 0
  try {
    await props.manager.downloadBfgJar((pct) => { jarProgress.value = pct })
    preflight.value = await props.manager.preflightBfg(repoPath.value)
  } catch (e) {
    actionError.value = getErrorMessage(e)
  } finally {
    jarDownloading.value = false
  }
}

/** 组装清理计划并开始五步执行 */
function startClean() {
  if (!allChecksOk.value) return
  const plan: BfgCleanPlan = {
    stripBiggerThanMb: stripMb.value,
    deleteFileGlobs: parseGlobs(deleteFiles.value),
    deleteFolderGlobs: parseGlobs(deleteFolders.value),
    // 敏感信息规则由扫描器生成（含明文），放在最前；手动规则追加在后
    replaceRules: [
      ...presetSecretRules.value,
      ...replaceText.value.split("\n").map((l) => l.trim()).filter(Boolean),
    ],
  }

  phase.value = "running"
  stepIndex.value = 0
  log.start("bfg")
  actionError.value = ""

  void (async () => {
    try {
      const result = await props.manager.runBfgClean(repoPath.value, plan, {
        onStep: (step) => {
          const idx = REPO_CLEAN_STEPS.findIndex((s) => s.key === step)
          if (idx >= 0) stepIndex.value = idx
        },
        onOutput: (chunk) => log.append(chunk),
      })
      resultData.value = result
      bfgCompleted.value = true
      log.finish("done")
      phase.value = "result"
      // 结果页附加事实（未推送引用 / HEAD 保护复查）不阻塞主流程，失败也只是少一行提示
      void refreshPostCleanFacts(plan)
    } catch (e) {
      log.finish(getErrorMessage(e))
      actionError.value = getErrorMessage(e)
      // 失败回检查阶段让用户看到具体失败项
      phase.value = "check"
    }
  })()
}

/**
 * 结果页附加事实：未推送引用统计 + HEAD 保护复查。
 * 失败只降级（对应提示不显示），不影响清理结果本身。
 */
async function refreshPostCleanFacts(plan: BfgCleanPlan): Promise<void> {
  try {
    const [cov, residue] = await Promise.all([
      props.manager.getBfgRefCoverage(repoPath.value),
      props.manager.getBfgHeadResidue(repoPath.value, plan),
    ])
    refCoverage.value = cov
    headResidue.value = residue
  } catch {
    /* 附加事实取不到就少两行提示，不打断结果页 */
  }
}

/** 强推远端（复用现有 forcePushToAll；成功后自动收尾 fetch --prune + gc 清除本地残留） */
async function forcePush() {
  if (forcePushing.value || finalizing.value) return
  forcePushing.value = true
  actionError.value = ""
  try {
    const res = await props.manager.forcePushToAll(props.project.id)
    // 逐平台结果（含未配置远程的 skipped）：把「结果见上方提示」换成真实名单
    const rows = PLATFORM_META
      .map((pm) => ({ pm, result: res[pm.key] }))
      .filter((row) => !!row.result)
      .map(({ pm, result }) => ({
        key: pm.key,
        label: pm.label,
        ok: result.ok,
        skipped: !!result.skipped,
        canceled: !!result.canceled,
        reason: (result.stderr || "").split("\n")[0].slice(0, 120),
      }))
    pushResults.value = rows
    // 远端已覆盖：至少真推了一个平台，且没有任何平台失败/取消（未配置远程的 skipped 不算失败）
    const attempted = rows.filter((row) => !row.skipped)
    remoteCovered.value = attempted.length > 0 && attempted.every((row) => row.ok)
    const failed = rows.filter((row) => !row.ok && !row.skipped)
    const pushMsg = failed.length > 0
      ? `${props.i18n.bfgForcePushDone}（${failed.length} ${props.i18n.bfgForcePushFailedCount}）`
      : props.i18n.bfgForcePushDone
    await runFinalize(pushMsg)
  } catch (e) {
    actionError.value = getErrorMessage(e)
  } finally {
    forcePushing.value = false
  }
}

/** 收尾：fetch --prune 全部远程 + reflog 过期 + gc（同步远程跟踪引用并物理清除本地残留） */
async function runFinalize(prefixMsg?: string) {
  finalizing.value = true
  try {
    log.append(`\n${props.i18n.bfgFinalizing}\n`)
    const { fetchErrors } = await props.manager.finalizeBfgClean(repoPath.value, (chunk) => log.append(chunk))
    // 收尾后再测体积：此前 refs/remotes 仍指旧历史，测出来的体积几乎不降（原实现就是在收尾前测的）
    const freshSize = await props.manager.measureRepoSize(repoPath.value).catch(() => null)
    if (freshSize !== null && resultData.value) {
      resultData.value = { ...resultData.value, sizeAfter: freshSize }
    }
    const suffix = fetchErrors.length > 0
      ? props.i18n.bfgFinalizeFetchFailed.replace("{0}", fetchErrors.map((e) => e.remote).join(", "))
      : props.i18n.bfgFinalizeDone
    actionError.value = prefixMsg ? `${prefixMsg}；${suffix}` : suffix
  } catch (e) {
    actionError.value = getErrorMessage(e)
  } finally {
    finalizing.value = false
  }
}

/** 逐平台状态文案 */
function pushStatusText(row: { ok: boolean, skipped: boolean, canceled: boolean, reason: string }): string {
  if (row.skipped) return props.i18n.bfgPushPlatformSkipped
  if (row.ok) return props.i18n.bfgPushPlatformOk
  if (row.canceled) return fmtTemplate(props.i18n.bfgPushPlatformFailed, props.i18n.canceled)
  return fmtTemplate(props.i18n.bfgPushPlatformFailed, row.reason || "—")
}

/** 打开备份所在文件夹（bundle 在应用数据目录，不在 .git 内；优先选中文件，无 shell 能力时退化为打开目录） */
function openBackupLocation(): void {
  const backupPath = resultData.value?.backupPath
  if (!backupPath) return
  if (revealLocalPath(backupPath)) return
  const dir = getNodeFsPathOs()?.path.dirname(backupPath) ?? ""
  if (dir) void openLocalPath(dir)
}

/** 「完成」：配置了远程且未强推（远端仍是旧历史）时二次确认；已强推或纯本地仓库直接关 */
function onDoneClick(): void {
  if (!hasAnyRemote.value || remoteCovered.value) {
    emit("close", bfgCompleted.value)
    return
  }
  showConfirm(
    props.i18n.bfgConfirmFinishTitle,
    props.i18n.bfgConfirmFinishMessage,
    () => emit("close", bfgCompleted.value),
    props.i18n.bfgConfirmFinishAccept,
  )
}
</script>
