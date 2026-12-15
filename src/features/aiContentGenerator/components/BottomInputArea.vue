<!-- 底部输入区（Composer）：动作菜单 + 多行输入 + 发送/停止，始终渲染 -->
<template>
  <div class="bottom-input-section">
    <div class="composer">
      <!-- 动作菜单触发器：6 个 AI 快捷动作，仅选中文档时可用 -->
      <div class="composer-actions">
        <Button
          variant="ghost"
          size="xsmall"
          dense
          icon="menu"
          :disabled="!editTargetDoc || isGenerating"
          :title="i18n.composerActionsTitle"
          :aria-label="i18n.composerActionsTitle"
          @click="toggleActionMenu"
        />
        <!-- 弹出菜单：动作列表（popup 模式，坐标由触发按钮事件给出） -->
        <TieredMenu
          ref="actionMenu"
          :model="actionMenuItems"
          popup
          size="xsmall"
          :aria-label="i18n.composerActionsTitle"
          @select="onActionPick"
        />
      </div>

      <!-- 多行输入：Ctrl/Cmd+Enter 发送 -->
      <Textarea
        class="composer-input"
        size="xsmall"
        fluid
        auto-resize
        :min-rows="1"
        :max-rows="6"
        :model-value="editCustomInput"
        :placeholder="i18n.composerPlaceholder"
        :disabled="isGenerating"
        @update:model-value="onEditCustomInputChange"
        @keydown.ctrl.enter.prevent="$emit('customEdit')"
        @keydown.meta.enter.prevent="$emit('customEdit')"
      />

      <!-- 按钮：发送（编辑/提问共用；无目标且有输入时为问答模式） -->
      <Button
        v-if="!isGenerating"
        variant="primary"
        size="xsmall"
        icon="send"
        :disabled="!canExecute"
        :title="i18n.composerSend"
        :aria-label="i18n.composerSend"
        class="composer-submit"
        @click="$emit('customEdit')"
      />
      <!-- 纯图标按钮：停止生成（ariaLabel："停止生成"） -->
      <Button
        v-else
        variant="danger"
        size="xsmall"
        icon="stop"
        :aria-label="i18n.stopGenerating"
        :title="i18n.stopGenerating"
        class="composer-submit"
        @click="$emit('stop')"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import type { TieredMenuItem } from "@/components/TieredMenu.vue"
import type { SkillItem, TargetDoc } from "@/types/ai"
import { computed, ref } from "vue"
import Button from "@/components/Button.vue"
import Textarea from "@/components/Textarea.vue"
import TieredMenu from "@/components/TieredMenu.vue"
import { canExecuteEdit } from "../utils"
import { ACTION_META } from "../types"
import type { EditActionKey } from "../types"

interface Props {
  /** 国际化文案 */
  i18n: Record<string, string>
  isGenerating: boolean
  editTargetDoc: TargetDoc | null
  editCustomInput: string
  currentSkill: SkillItem | null
  currentSkillIndex: number
}

const props = defineProps<Props>()

const emit = defineEmits<{
  'aiEdit': [action: EditActionKey]
  'stop': []
  'customEdit': []
  'update:editCustomInput': [value: string]
}>()

/** 动作菜单实例（popup 模式经 defineExpose 的 toggle 在事件坐标处浮出） */
const actionMenu = ref<InstanceType<typeof TieredMenu> | null>(null)

/** 动作菜单项：文案与图标均来自 ACTION_META 单一数据源 */
const actionMenuItems = computed<TieredMenuItem[]>(() =>
  (Object.keys(ACTION_META) as EditActionKey[]).map((key) => ({
    key,
    label: props.i18n[ACTION_META[key].labelKey],
    icon: ACTION_META[key].icon,
    disabled: props.isGenerating || !props.editTargetDoc,
  })),
)

/** 弹出 / 收起动作菜单 */
const toggleActionMenu = (event: MouseEvent) => {
  actionMenu.value?.toggle(event)
}

/** 菜单选择 → 执行对应快捷动作 */
const onActionPick = (item: TieredMenuItem) => {
  emit("aiEdit", item.key as EditActionKey)
}

/** 自定义编辑输入变更 */
const onEditCustomInputChange = (value: string) => {
  emit("update:editCustomInput", value ?? "")
}

// 与 index.vue handleCustomEdit 校验共用同一判定，避免按钮态与提交行为漂移
const canExecute = computed(() =>
  canExecuteEdit(!!props.editTargetDoc, props.currentSkillIndex >= 0, props.editCustomInput),
)
</script>

<style scoped lang="scss">
@use "./styles/BottomInputArea.scss" as *;
</style>
