<!-- 面板设置抽屉：模型/联网、Agent 执行、技能、会话与危险操作（从主界面移出的低频选项） -->
<template>
  <Teleport to="body">
    <Drawer
      :visible="visible"
      :header="i18n.settingsTitle"
      position="right"
      size="small"
      dismissable-mask
      :close-label="i18n.dialogClose"
      :aria-label="i18n.settingsTitle"
      @update:visible="$emit('update:visible', $event)"
    >
      <div class="agent-settings">
        <!-- ============ 模型 ============ -->
        <section class="settings-group">
          <h3 class="settings-group-title">
            {{ i18n.settingsGroupModel }}
          </h3>

          <div class="settings-stack">
            <!-- 模型下拉（默认 / 常用 / 全部 / 自定义...）或自定义模型名输入 -->
            <Input
              v-if="selectedModel === 'custom'"
              size="xsmall"
              :model-value="customModel"
              :placeholder="i18n.modelCustomPlaceholder"
              :title="effectiveModelLabelText"
              @update:model-value="$emit('update:customModel', String($event ?? ''))"
            />
            <Select
              v-else
              size="xsmall"
              :model-value="selectedModel"
              :options="modelOptions"
              :placeholder="i18n.modelDefault"
              :title="effectiveModelLabelText"
              @update:model-value="$emit('update:selectedModel', String($event ?? ''))"
            />
            <p class="settings-hint">
              {{ effectiveModelLabelText }}
            </p>
          </div>

          <!-- 思考（仅 DeepSeek 思考模型可见；Agent 工具调用需要确定性输出，故禁用并说明） -->
          <div
            v-if="supportsThinking"
            class="settings-row"
          >
            <span class="settings-row-label">{{ i18n.thinkingTitle }}</span>
            <Switch
              size="xsmall"
              :model-value="enableThinking"
              :label="i18n.thinkingLabel"
              :disabled="supportsAgent"
              @update:model-value="$emit('update:enableThinking', $event)"
            />
          </div>
          <p
            v-if="supportsThinking && supportsAgent"
            class="settings-hint"
          >
            {{ i18n.agentThinkingDisabled }}
          </p>
          <!-- 思考强度（仅思考开启时可见） -->
          <div
            v-if="supportsThinking && enableThinking"
            class="settings-stack"
          >
            <span class="settings-row-label">{{ i18n.reasoningEffortTitle }}</span>
            <Select
              size="xsmall"
              :model-value="reasoningEffort"
              :options="reasoningEffortOptions"
              @update:model-value="onReasoningEffortChange"
            />
          </div>

          <div class="settings-row">
            <span class="settings-row-label">{{ i18n.webSearchLabel }}</span>
            <Switch
              size="xsmall"
              :model-value="webSearch"
              @update:model-value="$emit('update:webSearch', $event)"
            />
          </div>
          <p class="settings-hint">
            {{ i18n.webSearchHint }}
          </p>
        </section>

        <!-- ============ Agent 执行 ============ -->
        <section class="settings-group">
          <h3 class="settings-group-title">
            {{ i18n.settingsGroupAgent }}
          </h3>
          <div class="settings-row">
            <span class="settings-row-label">{{ i18n.agentWriteLabel }}</span>
            <Switch
              size="xsmall"
              :model-value="agentWriteEnabled"
              @update:model-value="$emit('update:agentWriteEnabled', $event)"
            />
          </div>
          <p class="settings-hint">
            {{ i18n.agentWriteTitle }}
          </p>
          <!-- 写前快照与步数是安全/性能默认值：只说明，不给调参入口 -->
          <p class="settings-hint">
            {{ i18n.agentSnapshotInfo }}
          </p>
          <p class="settings-hint">
            {{ localize(i18n, "agentStepsInfo", { n: agentMaxSteps }) }}
          </p>
        </section>

        <!-- ============ 技能 ============ -->
        <section class="settings-group">
          <h3 class="settings-group-title">
            {{ i18n.settingsGroupSkills }}
          </h3>
          <div class="settings-actions">
            <!-- 按钮：预览当前技能细则（未选技能时禁用） -->
            <Button
              variant="ghost"
              size="xsmall"
              icon="eye"
              block
              :disabled="!currentSkill"
              :title="currentSkill ? i18n.skillPreviewTitle : i18n.skillNone"
              @click="showSkillPreview = true"
            >
              {{ i18n.skillPreviewTitle }}
            </Button>
            <!-- 按钮：重新扫描技能列表 -->
            <Button
              variant="ghost"
              size="xsmall"
              icon="refresh"
              block
              @click="$emit('reloadSkills')"
            >
              {{ i18n.skillRefreshTitle }}
            </Button>
            <!-- 按钮：打开 Skills 管理弹窗 -->
            <Button
              variant="ghost"
              size="xsmall"
              icon="settings"
              block
              @click="showSkillsManager"
            >
              {{ i18n.manageSkills }}
            </Button>
          </div>
        </section>

        <!-- ============ 会话 ============ -->
        <section class="settings-group">
          <h3 class="settings-group-title">
            {{ i18n.settingsGroupSession }}
          </h3>
          <div class="settings-actions">
            <!-- 按钮：历史会话（恢复/删除） -->
            <Button
              variant="ghost"
              size="xsmall"
              icon="history"
              block
              @click="$emit('openSessions')"
            >
              {{ i18n.agentSessionsOpen }}
            </Button>
            <!-- 按钮：新会话（丢弃当前运行时上下文） -->
            <Button
              variant="ghost"
              size="xsmall"
              icon="plus"
              block
              @click="$emit('newSession')"
            >
              {{ i18n.agentSessionNew }}
            </Button>
          </div>
        </section>

        <!-- ============ 危险操作 ============ -->
        <section class="settings-group">
          <h3 class="settings-group-title">
            {{ i18n.settingsGroupDanger }}
          </h3>
          <div class="settings-actions">
            <!-- 按钮：清除当前结果（不影响历史会话） -->
            <Button
              variant="ghost"
              severity="danger"
              size="xsmall"
              icon="delete"
              block
              @click="$emit('clearResult')"
            >
              {{ i18n.settingsClearResult }}
            </Button>
          </div>
        </section>
      </div>

      <!-- 技能细则预览弹窗 -->
      <SkillPreviewModal
        v-if="showSkillPreview"
        :i18n="i18n"
        :current-skill="currentSkill"
        @close="showSkillPreview = false"
      />
    </Drawer>
  </Teleport>
</template>

<script setup lang="ts">
import type { SelectGroupOption, SelectOption } from "@/components/Select.vue"
import type { ProviderModels } from "@/config/aiModels"
import type { DeepSeekReasoningEffort, SkillItem } from "@/types/ai"
import { computed, ref } from "vue"
import Button from "@/components/Button.vue"
import Drawer from "@/components/Drawer.vue"
import Input from "@/components/Input.vue"
import Select from "@/components/Select.vue"
import Switch from "@/components/Switch.vue"
import SkillPreviewModal from "./SkillPreviewModal.vue"
import { showSkillsManager } from "../skills"
import { localize } from "../utils"

const props = defineProps<{
  /** 国际化文案 */
  i18n: Record<string, string>
  /** 抽屉可见性（受控） */
  visible: boolean
  selectedModel: string
  customModel: string
  availableModels: ProviderModels
  /** 本次实际生效的模型名（Dock 本地选择或全局设置解析结果） */
  effectiveModel: string
  /** 生效模型的来源：dock = Dock 本地设置，global = 超级面板全局设置 */
  effectiveModelSource: "dock" | "global"
  supportsThinking: boolean
  /** 当前供应商支持 Agent 工具调用：思考在工具链路下强制关闭 */
  supportsAgent: boolean
  enableThinking: boolean
  /** 思考强度（DeepSeek 思考模式：low/high/max） */
  reasoningEffort: DeepSeekReasoningEffort
  webSearch: boolean
  /** Agent 是否允许修改笔记（默认关闭） */
  agentWriteEnabled: boolean
  /** Agent 单轮最大步数（只读展示的默认值） */
  agentMaxSteps: number
  /** 当前选中技能（为空时禁用「预览技能细则」） */
  currentSkill: SkillItem | null
}>()

const emit = defineEmits<{
  'update:visible': [value: boolean]
  'update:selectedModel': [value: string]
  'update:customModel': [value: string]
  'update:enableThinking': [value: boolean]
  'update:reasoningEffort': [value: DeepSeekReasoningEffort]
  'update:webSearch': [value: boolean]
  'update:agentWriteEnabled': [value: boolean]
  'reloadSkills': []
  'openSessions': []
  'newSession': []
  'clearResult': []
}>()

/** 技能细则预览弹窗（只在抽屉内使用，本地自持） */
const showSkillPreview = ref(false)

/** 模型下拉选项：默认模型 + 常用分组 + 全部分组 + 自定义（空分组不渲染） */
const modelOptions = computed<Array<SelectOption | SelectGroupOption>>(() => {
  const options: Array<SelectOption | SelectGroupOption> = [
    { value: "", label: props.i18n.modelDefault },
  ]
  if (props.availableModels.common.length > 0) {
    options.push({
      isGroup: true,
      label: props.i18n.modelGroupCommon,
      options: props.availableModels.common.map((m) => ({ value: m.value, label: m.label })),
    })
  }
  if (props.availableModels.all.length > 0) {
    options.push({
      isGroup: true,
      label: props.i18n.modelGroupAll,
      options: props.availableModels.all.map((m) => ({ value: m.value, label: m.label })),
    })
  }
  options.push({ value: "custom", label: props.i18n.modelCustom })
  return options
})

/** 「本次使用：<模型> · <来源>」：模型为空时按「默认模型」展示，来源区分 Dock / 全局 */
const effectiveModelLabelText = computed(() => {
  const model = props.effectiveModel || props.i18n.modelDefault || ""
  const source = props.effectiveModelSource === "dock"
    ? props.i18n.effectiveModelSourceDock
    : props.i18n.effectiveModelSourceGlobal
  // 兼容 i18n 产物过期：缺模板时退化为「模型 · 来源」，不抛错
  const template = props.i18n.effectiveModelLabel || "{model}"
  const text = template.replace("{model}", model)
  return source ? `${text} · ${source}` : text
})

/** 思考强度选项（DeepSeek 官方 low/high/max） */
const reasoningEffortOptions = computed<SelectOption[]>(() => [
  { value: "low", label: props.i18n.reasoningEffortLow },
  { value: "high", label: props.i18n.reasoningEffortHigh },
  { value: "max", label: props.i18n.reasoningEffortMax },
])

/** 思考强度变更（Select 值为 string | number | boolean | null，收敛为 DeepSeek 官方枚举） */
const onReasoningEffortChange = (value: string | number | boolean | null) => {
  emit("update:reasoningEffort", String(value ?? "high") as DeepSeekReasoningEffort)
}
</script>

<style scoped lang="scss">
@use "../styles/AgentSettingsDrawer.scss" as *;
</style>
