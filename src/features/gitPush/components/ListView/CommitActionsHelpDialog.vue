<!-- gitPush 提交操作说明：集中解释 LOG 行内各图标按钮的作用与风险 -->
<template>
  <Teleport to="body">
    <Dialog
      :visible="true"
      :closable="false"
      size="medium"
      :style="dialogStyle"
      @update:visible="emit('close')"
    >
      <template #header="{ headerId }">
        <div class="gp-cah__title-row">
          <Icon
            icon="mdi:help-circle-outline"
            height="12"
          />
          <span
            :id="headerId"
            class="gp-cah__title"
          >{{ i18n.commitActionsHelpTitle }}</span>
        </div>
        <Button
          variant="ghost"
          size="xsmall"
          dense
          icon="close"
          :title="i18n.close"
          @click="emit('close')"
        />
      </template>

      <div class="gp-cah">
        <div class="gp-cah__hint">
          {{ i18n.commitActionsHelpHint }}
        </div>
        <!-- 名称 + 一句话作用；图标与 LOG 行内按钮一一对应，便于对照辨认 -->
        <ul class="gp-cah__list">
          <li
            v-for="item in items"
            :key="item.name"
            class="gp-cah__item"
          >
            <span class="gp-cah__icon">
              <Icon
                :icon="item.icon"
                height="12"
              />
            </span>
            <span class="gp-cah__name">{{ item.name }}</span>
            <span class="gp-cah__tip">{{ item.tip }}</span>
          </li>
        </ul>
      </div>

      <template #footer>
        <Button
          variant="primary"
          size="small"
          @click="emit('close')"
        >
          {{ i18n.commitActionsHelpClose }}
        </Button>
      </template>
    </Dialog>
  </Teleport>
</template>

<script setup lang="ts">
// 提交操作说明弹窗：纯展示，不读取业务数据；文案与 LOG 行 tooltip 共用同一组 i18n 键。
import { Icon } from "@iconify/vue"
import Button from "@/components/Button.vue"
import Dialog from "@/components/Dialog.vue"

const props = defineProps<{
  i18n: Record<string, any>
}>()

const emit = defineEmits<{
  close: []
}>()

/** 覆盖 medium 档 400px：名称列 + 释文列并排，窄 Dock 下按 92vw 收敛 */
const dialogStyle = {
  "--si-dialog-width": "min(620px, 92vw)",
} as Record<string, string>

/** 与 BranchCommitList 行内按钮同序：修正 / 打 Tag / 重置 / 拣选 / 还原 / 变基 / 删除 / 搜索 */
const items = [
  { icon: "mdi:pencil-outline", name: props.i18n.ruleFixOpen, tip: props.i18n.commitFixTip },
  { icon: "mdi:tag-plus-outline", name: props.i18n.createTag, tip: props.i18n.commitTagTip },
  { icon: "mdi:history", name: props.i18n.resetOpen, tip: props.i18n.commitResetTip },
  { icon: "mdi:source-branch", name: props.i18n.cherryPickOpen, tip: props.i18n.commitCherryPickTip },
  { icon: "mdi:undo-variant", name: props.i18n.revertOpen, tip: props.i18n.commitRevertTip },
  { icon: "mdi:source-branch-sync", name: props.i18n.rebaseOpen, tip: props.i18n.commitRebaseTip },
  { icon: "mdi:delete-outline", name: props.i18n.dropCommitOpen, tip: props.i18n.commitDropTip },
  { icon: "mdi:magnify", name: props.i18n.commitSearchOpen, tip: props.i18n.commitSearchTip },
]
</script>

<style lang="scss">
@use "../../styles/CommitActionsHelpDialog.scss";
</style>
