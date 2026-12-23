<!-- 里程碑规则编辑对话框：里程碑阈值表格 + 成就管理 + 等级曲线配置 -->
<template>
  <Teleport to="body">
    <Dialog
      class="rule-editor-panel"
      :visible="visible"
      :close-label="i18n.closeLabel"
      dismissable-mask
      @update:visible="handleDialogVisible"
    >
      <!-- 标题行：标题由 DialogHeading 排布，关闭由共享动作区渲染 -->
      <template #header="{ headerId }">
        <DialogHeading
          :title="i18n.ruleEditorTitle"
          :title-id="headerId"
        />
      </template>

      <!-- Tab bar：共享 Tabs 五件套（受控 value；非 lazy 以保留各 Tab 内部状态） -->
      <div class="rule-editor-tabs">
        <Tabs
          :value="activeTab"
          size="xsmall"
          @update:value="(v) => activeTab = v as MilestoneTabKey"
        >
          <TabList>
            <Tab value="milestones">
              <!-- Tab："里程碑规则" -->
              {{ i18n.rulesTab }}
            </Tab>
            <Tab value="achievements">
              <!-- Tab："自定义成就" -->
              {{ i18n.achievementsTab }}
            </Tab>
            <Tab value="level">
              <!-- Tab："等级设置" -->
              {{ i18n.levelsTab }}
            </Tab>
          </TabList>
        </Tabs>
      </div>

      <!-- Milestones tab toolbar -->
      <div
        v-if="activeTab === 'milestones'"
        class="rule-editor-toolbar"
      >
        <label class="level-count-label">
          <!-- 标签："每类里程碑级数:" -->
          {{ i18n.levelCountLabel }}
          <input
            type="number"
            class="level-count-input"
            :value="levelCount"
            min="1"
            @change="onLevelCountChange"
          />
        </label>
        <button
          class="btn-reset-all"
          @click="onResetAll"
        >
          <!-- 按钮："恢复默认值" -->
          {{ i18n.resetToDefault }}
        </button>
      </div>

      <div class="rule-editor-body">
        <!-- ═══ Milestones Tab ═══ -->
        <div v-show="activeTab === 'milestones'">
          <div class="rule-editor-help">
            <p class="help-title">
              <!-- 帮助标题："使用说明" -->
              {{ i18n.ruleHelpTitle }}
            </p>
            <ul class="help-list">
              <li>{{ i18n.ruleHelp1 }}</li>
              <li>{{ i18n.ruleHelp2 }}</li>
              <li>{{ i18n.ruleHelp3 }}</li>
              <li>{{ i18n.ruleHelp4 }}</li>
              <li>{{ i18n.ruleHelp5 }}</li>
            </ul>
          </div>

          <div class="level-header-row">
            <div class="level-header-spacer"></div>
            <div class="level-header-inputs">
              <span
                v-for="i in levelCount"
                :key="i"
                class="level-header-label"
              >Lv.{{ i }}</span>
            </div>
          </div>
          <div
            v-for="row in editableRows"
            :key="row.key"
            class="rule-row"
          >
            <div class="rule-row-header">
              <IconWrapper
                class="rule-row-icon"
                :name="row.icon as IconKey"
                :size="14"
              />
              <span class="rule-row-label">{{ row.label }}</span>
              <button
                class="btn-reset-row"
                :title="i18n.resetRowHint"
                @click="onResetRow(row.key)"
              >
                ↺
              </button>
            </div>
            <div class="rule-row-inputs">
              <input
                v-for="(_val, idx) in row.targets"
                :key="idx"
                type="number"
                class="rule-input"
                :value="row.targets[idx]"
                min="0"
                @change="(e: Event) => onTargetChange(row.key, idx, (e.target as HTMLInputElement).value)"
              />
            </div>
          </div>
        </div>

        <!-- ═══ Achievements Tab（自定义成就管理） ═══ -->
        <AchievementsTab
          v-show="activeTab === 'achievements'"
          :i18n="i18n"
        />

        <!-- ═══ Level Tab（等级设置） ═══ -->
        <LevelConfigTab
          v-show="activeTab === 'level'"
          :visible="visible"
          :i18n="i18n"
        />
      </div>

      <template #footer>
        <div class="rule-editor-footer">
          <button
            class="btn-cancel"
            @click="$emit('close')"
          >
            <!-- 按钮："关闭" -->
            {{ i18n.closeLabel }}
          </button>
          <button
            v-if="activeTab === 'milestones'"
            class="btn-save"
            @click="onSave"
          >
            <!-- 按钮："保存规则" -->
            {{ i18n.saveRules }}
          </button>
        </div>
      </template>
    </Dialog>
  </Teleport>
</template>

<script setup lang="ts">
import type { MilestoneTypeKey } from "../../types/milestoneRules"
import type { IconKey } from "@/config/icons"
import {
  computed,
  ref,
  watch,
} from "vue"
import Dialog from "@/components/Dialog.vue"
import DialogHeading from "@/components/DialogHeading.vue"
import IconWrapper from "@/components/IconWrapper.vue"
import Tab from "@/components/Tab.vue"
import TabList from "@/components/TabList.vue"
import Tabs from "@/components/Tabs.vue"
import { useMilestoneStorage } from "../../composables/useMilestoneStorage"
import { MILESTONE_TYPES } from "../../types/milestoneRules"
import { generateDefaultRules } from "../../utils/milestones"
import AchievementsTab from "./AchievementsTab.vue"
import LevelConfigTab from "./LevelConfigTab.vue"

interface Row {
  key: MilestoneTypeKey
  icon: string
  label: string
  targets: number[]
}

interface Props {
  visible: boolean
  i18n?: Record<string, any>
}

const props = withDefaults(defineProps<Props>(), {
  i18n: () => ({}),
})
const emit = defineEmits<{
  close: []
}>()

/** 共享 Dialog 的关闭请求（关闭按钮 / 遮罩 / Esc）统一回到原 close 事件 */
function handleDialogVisible(next: boolean) {
  if (!next) emit("close")
}

const {
  customRules,
  saveRules,
} = useMilestoneStorage()

// ── Tabs ──
/** 三个 Tab 的取值（与 Tabs/Tab 的 value 严格相等判定对应） */
type MilestoneTabKey = "milestones" | "achievements" | "level"
const activeTab = ref<MilestoneTabKey>("milestones")

// ── Milestones state ──
const editableRows = ref<Row[]>([])

function buildRows(rules: Record<string, number[]>): Row[] {
  // 默认规则恒作兜底：个别类型缺失/空数组时取默认列，避免编辑行空白
  const defaults = generateDefaultRules()
  return MILESTONE_TYPES.map((t) => ({
    key: t.key,
    icon: t.icon,
    label: props.i18n[t.labelKey] ?? t.key,
    targets: [...(rules[t.key]?.length ? rules[t.key] : (defaults[t.key] ?? []))],
  }))
}

watch(() => [props.visible, customRules.value], () => {
  if (props.visible) {
    editableRows.value = buildRows(customRules.value)
    activeTab.value = "milestones"
  }
}, { immediate: true })

const levelCount = computed(() => {
  const first = editableRows.value[0]
  return first ? first.targets.length : 10
})

function onTargetChange(typeKey: MilestoneTypeKey, idx: number, raw: string) {
  const row = editableRows.value.find((r) => r.key === typeKey)
  if (row && idx < row.targets.length) {
    const v = Number.parseInt(raw)
    // 留空/非数字视为 0：0 表示该等级及之后不再生成里程碑
    row.targets[idx] = Number.isNaN(v) ? 0 : Math.max(0, v)
  }
}

function onLevelCountChange(e: Event) {
  const count = Number.parseInt((e.target as HTMLInputElement).value) || 10
  const clamped = Math.max(1, count)
  for (const row of editableRows.value) {
    while (row.targets.length < clamped) {
      const last = row.targets[row.targets.length - 1] || 10
      row.targets.push(Math.max(1, Math.round(last * 1.3)))
    }
    row.targets.length = clamped
  }
}

function onResetRow(key: MilestoneTypeKey) {
  const defaults = generateDefaultRules(levelCount.value)
  const row = editableRows.value.find((r) => r.key === key)
  if (row) {
    row.targets = [...(defaults[key] ?? row.targets)]
  }
}

function onResetAll() {
  const defaults = generateDefaultRules(levelCount.value)
  editableRows.value = buildRows(defaults)
}

function onSave() {
  const rules: Record<string, number[]> = {}
  for (const row of editableRows.value) {
    const targets = [...row.targets]
    // 裁剪末尾 0（0 表示该等级起不再生成）；全 0 时保留单个 0 使该类型整体不生成
    while (targets.length > 1 && targets[targets.length - 1] <= 0) {
      targets.pop()
    }
    rules[row.key] = targets
  }
  saveRules(rules)
  emit("close")
}
</script>

<style scoped lang="scss">
@use "../../styles/MilestoneRuleEditor.scss";
@use '../../styles/index.scss' as stats;
</style>
