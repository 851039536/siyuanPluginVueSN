<!-- gitPush 设置汇总弹窗：左侧按用户任务分区（工作流 / 网络与性能 / 高级与自动化 / 提交规则 / ...） -->
<template>
  <div
    ref="rootRef"
    tabindex="-1"
    class="gp-mask"
    @keydown.escape="$emit('close')"
    @click.self="$emit('close')"
  >
    <div class="gp-dialog gp-dialog--settings">
      <!-- 弹窗头部 -->
      <div class="gp-dialog-header">
        <!-- 弹窗标题："设置" -->
        <span class="gp-dialog-title">{{ i18n.settings }}</span>
        <!-- 关闭按钮（tooltip："关闭"） -->
        <Button
          variant="ghost"
          size="xsmall"
          dense
          icon="close"
          :title="i18n.close"
          :aria-label="i18n.close"
          @click="$emit('close')"
        />
      </div>

      <div class="gp-settings-layout">
        <!-- 左侧分区导航 -->
        <nav class="gp-settings-nav">
          <button
            v-for="sec in sections"
            :key="sec.id"
            class="gp-settings-nav-btn"
            :class="{ active: activeSection === sec.id }"
            :title="i18n[sec.labelKey]"
            @click="activeSection = sec.id"
          >
            <Icon
              :icon="sec.icon"
              height="14"
            />
            <!-- 导航项文案："工作流" / "网络与性能" / "高级与自动化" / "提交规则" / ... -->
            <span>{{ i18n[sec.labelKey] }}</span>
          </button>
        </nav>

        <!-- 右侧内容区 -->
        <div class="gp-settings-content">
          <!-- ── 工作流分区：推送行为与 Compare 基线 ── -->
          <template v-if="activeSection === 'workflow'">
            <!-- 提示文案："改动即时保存并生效"（数字/文本项失焦或回车提交） -->
            <div class="gp-set-hint">
              {{ i18n.settingsDisplayHint }}
            </div>
            <PushLinkSettingsSection
              :i18n="i18n"
              :push-branch-mode="pushBranchMode"
              :compare-base-branch="compareBaseBranch"
              :gitea-site-url="giteaSiteUrl"
              @save-branch-mode="$emit('saveBranchMode', $event)"
              @save-compare-base="$emit('saveCompareBase', $event)"
              @save-gitea-site-url="$emit('saveGiteaSiteUrl', $event)"
            />
            <FeedbackSettingsSection
              :i18n="i18n"
              :auto-close-seconds="successAutoCloseSeconds"
              @save="$emit('saveSuccessAutoCloseSeconds', $event)"
            />
          </template>

          <!-- ── 网络与性能分区：手动命令超时 / 并发 / 需同步检查平台 ── -->
          <template v-else-if="activeSection === 'network'">
            <div class="gp-set-hint">
              {{ i18n.settingsDisplayHint }}
            </div>
            <PerformanceSettingsSection
              :i18n="i18n"
              :concurrency="concurrency"
              :network-timeout="networkTimeout"
              :local-timeout="localTimeout"
              :remote-check-platforms="remoteCheckPlatforms"
              @save="$emit('save', $event)"
              @save-network-timeout="$emit('saveNetworkTimeout', $event)"
              @save-local-timeout="$emit('saveLocalTimeout', $event)"
              @save-remote-check-platforms="$emit('saveRemoteCheckPlatforms', $event)"
            />
          </template>

          <!-- ── 高级与自动化分区：实时探测 + 本地索引 ── -->
          <template v-else-if="activeSection === 'automation'">
            <div class="gp-set-hint">
              {{ i18n.settingsDisplayHint }}
            </div>
            <ProbeSettingsSection
              :i18n="i18n"
              :probe-config="probeConfig"
              :probe-watched-count="probeWatchedCount"
              :probe-workspace-watched-count="probeWorkspaceWatchedCount"
              :probe-network-last-at="probeNetworkLastAt"
              :probe-network-failures="probeNetworkFailures"
              @save-probe-config="$emit('saveProbeConfig', $event)"
              @probe-now="$emit('probeNow')"
            />
            <IndexSettingsSection
              :i18n="i18n"
              :manager="manager"
            />
          </template>

          <!-- ── 提交规则分区 ── -->
          <template v-else-if="activeSection === 'rules'">
            <div class="gp-set-hint">
              {{ i18n.settingsDisplayHint }}
            </div>
            <RuleCheckSettingsSection
              :i18n="i18n"
              :rule-config="ruleConfig"
              @save-rule-config="$emit('saveRuleConfig', $event)"
            />
          </template>

          <!-- ── 分类分区：项目分类增删改（内联，不再单独开窗） ── -->
          <CategorySettingsSection
            v-else-if="activeSection === 'categories'"
            :i18n="i18n"
            :categories="categories"
            @add-category="onAddCategory"
            @update-category="onUpdateCategory"
            @delete-category="onDeleteCategory"
          />

          <!-- ── 显示分区：提交分析显示设置 ── -->
          <template v-else-if="activeSection === 'display'">
            <!-- 提示文案："改动即时保存并生效" -->
            <div class="gp-set-hint">
              {{ i18n.settingsDisplayHint }}
            </div>
            <AnalysisSettingsForm
              :i18n="i18n"
              :view-settings="viewSettings"
              :years="yearOptions"
              @update="$emit('updateViewSettings', $event)"
            />
          </template>

          <!-- ── 推送账号分区：多账号认证 + 提交身份覆盖（自包含 CRUD）── -->
          <PushProfilesSection
            v-else-if="activeSection === 'accounts'"
            :i18n="i18n"
            :manager="manager"
          />

          <!-- ── Git 配置分区：全局 Git 配置管理（自包含，直接写入 ~/.gitconfig）── -->
          <GitConfigSection
            v-else
            :i18n="i18n"
            :manager="manager"
            scope="global"
          />
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
// gitPush 设置汇总弹窗外壳：分区导航 + 按分区懒渲染内容，各分区自持表单状态与保存时机
import type {
  CommitAnalysisViewSettings,
  CommitRuleConfig,
  GitPushManager,
  PlatformKey,
  ProbeConfig,
  ProjectCategory,
} from "../../types"
import { Icon } from "@iconify/vue"
import { ref } from "vue"
import Button from "@/components/Button.vue"
import { useDialogKeyboard } from "../../composables/useDialogKeyboard"
import AnalysisSettingsForm from "../CommitAnalysis/AnalysisSettingsForm.vue"
import GitConfigSection from "./GitConfigSection.vue"
import PushProfilesSection from "./PushProfilesSection.vue"
import CategorySettingsSection from "./settings/CategorySettingsSection.vue"
import IndexSettingsSection from "./settings/IndexSettingsSection.vue"
import PerformanceSettingsSection from "./settings/PerformanceSettingsSection.vue"
import ProbeSettingsSection from "./settings/ProbeSettingsSection.vue"
import PushLinkSettingsSection from "./settings/PushLinkSettingsSection.vue"
import RuleCheckSettingsSection from "./settings/RuleCheckSettingsSection.vue"
import FeedbackSettingsSection from "./settings/FeedbackSettingsSection.vue"

type SettingsSection = "workflow" | "network" | "automation" | "rules" | "categories" | "display" | "accounts" | "gitconfig"

defineProps<{
  i18n: Record<string, any>
  manager: GitPushManager
  concurrency: number
  /** 网络命令超时（秒） */
  networkTimeout: number
  /** 本地命令超时（秒） */
  localTimeout: number
  /** 「需同步」后台远程检查平台白名单（默认全部） */
  remoteCheckPlatforms: PlatformKey[]
  /** 提交规则配置（最短描述阈值 + 可选规则开关） */
  ruleConfig: CommitRuleConfig
  pushBranchMode: "all" | "head"
  /** Compare / 创建 PR 深链的基线分支（默认 main） */
  compareBaseBranch: string
  /** 当前生效的 Gitea 站点地址（设置弹窗内可改，留空恢复默认） */
  giteaSiteUrl: string
  /** 推送/提交成功结果自动关闭秒数；0 = 不自动关闭 */
  successAutoCloseSeconds: number
  /** 提交分析显示设置（父级预载后下发，与 popover 入口同源） */
  viewSettings: CommitAnalysisViewSettings
  /** 显示设置年份选项（数据年份 ∪ 今年 ∪ 已保存年份） */
  yearOptions: number[]
  /** 实时探测配置（三层：文件监听 / 工作区轮询 / 网络轮询） */
  probeConfig: ProbeConfig
  /** 已建立 .git 文件监听的项目数（0 = 环境不支持或监听关闭，已降级到轮询层） */
  probeWatchedCount: number
  probeWorkspaceWatchedCount: number
  /** 上次网络轮询完成时间（仅当前会话；未提供 = 尚未检查） */
  probeNetworkLastAt?: number | null
  /** 上次网络轮询失败的项目数 */
  probeNetworkFailures?: number
  /** 项目分类列表（「分类」分区内联增删改） */
  categories: ProjectCategory[]
}>()

const emit = defineEmits<{
  close: []
  save: [value: number]
  saveNetworkTimeout: [value: number]
  saveLocalTimeout: [value: number]
  saveRemoteCheckPlatforms: [platforms: PlatformKey[]]
  /** 提交规则配置局部更新（阈值提交与开关即时保存共用） */
  saveRuleConfig: [patch: Partial<CommitRuleConfig>]
  saveBranchMode: [mode: "all" | "head"]
  /** Compare / 创建 PR 深链的基线分支 */
  saveCompareBase: [value: string]
  /** Gitea 站点地址；空串代表恢复默认 */
  saveGiteaSiteUrl: [value: string]
  saveSuccessAutoCloseSeconds: [seconds: number]
  updateViewSettings: [patch: Partial<CommitAnalysisViewSettings>]
  /** 实时探测配置变更（即时保存并让运行中的探测按新配置重排） */
  saveProbeConfig: [config: ProbeConfig]
  /** 立即探测一次（清空预筛基准强制真查） */
  probeNow: []
  /** 分类增删改（由父级持久化并刷新列表） */
  addCategory: [name: string, color: string]
  updateCategory: [id: string, name: string, color: string]
  deleteCategory: [id: string]
}>()

/** 分类事件转发（多参数，故用脚本函数承接） */
function onAddCategory(name: string, color: string) {
  emit("addCategory", name, color)
}

function onUpdateCategory(id: string, name: string, color: string) {
  emit("updateCategory", id, name, color)
}

function onDeleteCategory(id: string) {
  emit("deleteCategory", id)
}

/** 分区导航元数据（按任务分区；图标均为本地 MDI 集已注册图标） */
const sections: { id: SettingsSection, icon: string, labelKey: string }[] = [
  {
    id: "workflow",
    icon: "mdi:source-branch-sync",
    labelKey: "settingsSectionWorkflow",
  },
  {
    id: "network",
    icon: "mdi:timer-outline",
    labelKey: "settingsSectionNetwork",
  },
  {
    id: "automation",
    icon: "mdi:cog-outline",
    labelKey: "settingsSectionAutomation",
  },
  {
    id: "rules",
    icon: "mdi:source-branch-check",
    labelKey: "settingsSectionRules",
  },
  {
    id: "categories",
    icon: "mdi:tag-outline",
    labelKey: "settingsSectionCategories",
  },
  {
    id: "display",
    icon: "mdi:eye-outline",
    labelKey: "settingsSectionDisplay",
  },
  {
    id: "accounts",
    icon: "mdi:account-key-outline",
    labelKey: "settingsSectionAccounts",
  },
  {
    id: "gitconfig",
    icon: "mdi:source-branch",
    labelKey: "settingsSectionGitConfig",
  },
]

const activeSection = ref<SettingsSection>("workflow")
// ⚠️ `rootRef` 必须保留为本地绑定：模板 `ref="rootRef"` 依赖它把根节点交给 composable 聚焦。
// TS 看不到「模板里的使用」，故以 void 显式消费，避免 noUnusedLocals 误判（同其他弹窗）。
const { rootRef } = useDialogKeyboard()
void rootRef
</script>

<style lang="scss">
@use "../../styles/SettingsDialog.scss";
</style>
