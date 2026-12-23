<!-- gitPush Git 配置弹窗：查看/编辑/新增/删除配置项（全局或项目级作用域） -->
<template>
  <Teleport to="body">
    <Dialog
      class="gp-gc-dialog"
      :visible="true"
      :dismissable-mask="true"
      :close-label="i18n.close"
      @update:visible="emit('close')"
    >
      <template #header="{ headerId }">
        <!-- 弹窗标题：项目级显示项目名，否则"Git 全局配置" -->
        <DialogHeading
          :title="title || i18n.gitConfigTitle"
          :title-id="headerId"
        >
          <template #icon>
            <Icon
              icon="mdi:information-outline"
              height="14"
            />
          </template>
        </DialogHeading>
      </template>

      <!-- 内容区：Git 配置管理面板（自包含：自行加载/编辑/新增/删除） -->
      <div class="gp-gc-body">
        <GitConfigSection
          :i18n="i18n"
          :manager="manager"
          :scope="scope"
          :project-path="projectPath"
        />
      </div>
    </Dialog>
  </Teleport>
</template>

<script setup lang="ts">
import type { GitPushManager } from "../../types"
import type { GitConfigScope } from "../../types/gitConfigDesc"
import { Icon } from "@iconify/vue"
import Dialog from "@/components/Dialog.vue"
import DialogHeading from "@/components/DialogHeading.vue"
import GitConfigSection from "./GitConfigSection.vue"

defineProps<{
  i18n: Record<string, any>
  manager: GitPushManager
  scope: GitConfigScope
  projectPath?: string
  title?: string
}>()

const emit = defineEmits<{
  close: []
}>()
</script>

<style lang="scss" scoped>
@use "../../styles/GitConfigDialog";
</style>
