<!-- 图片生成弹窗外壳：共享 Dialog 承载标题/Tab/内容（App.vue 统一调度入口） -->
<template>
  <Teleport to="body">
    <Dialog
      :visible="visible"
      class="image-creation-dialog"
      dismissable-mask
      @update:visible="handleVisibleChange"
    >
      <!-- 头部：图标 + 标题（"文章封面" / "代码图片"），关闭由共享动作区渲染 -->
      <template #header="{ headerId }">
        <DialogHeading
          :title="activeTab === 'cover' ? t.coverTitle : t.codeImageTitle"
          :title-id="headerId"
        >
          <template #icon>
            <IconWrapper
              :name="activeTab === 'cover' ? 'image' : 'code'"
              :size="16"
            />
          </template>
        </DialogHeading>
      </template>

      <!-- Tab 栏：共享 Tabs 五件套（受控 value；非 lazy 以保留各 Tab 内部状态） -->
      <div class="tab-bar">
        <Tabs
          :value="activeTab"
          size="xsmall"
          @update:value="(v) => switchTab(v as TabType)"
        >
          <TabList>
            <Tab value="cover">
              <IconWrapper
                name="image"
                :size="16"
              />
              <!-- Tab 标签："文章封面" -->
              <span>{{ t.coverTab }}</span>
            </Tab>
            <Tab value="codeImage">
              <IconWrapper
                name="code"
                :size="16"
              />
              <!-- Tab 标签："代码图片" -->
              <span>{{ t.codeImageTab }}</span>
            </Tab>
          </TabList>
        </Tabs>
      </div>

      <!-- 内容区 -->
      <div class="dialog-body">
        <!-- 文章封面 Tab（v-show 保留切换状态） -->
        <CoverTab
          v-show="activeTab === 'cover'"
          :visible="visible"
        />
        <!-- 代码图片 Tab -->
        <CodeImageTab v-show="activeTab === 'codeImage'" />
      </div>
    </Dialog>
  </Teleport>
</template>

<script setup lang="ts">
/**
 * 图片生成弹窗外壳：标题栏 + Tab 切换 + 内容区（App.vue 统一调度入口）
 */
import type {
  ImageCreationI18n,
  TabType,
} from "./types"
import Dialog from "@/components/Dialog.vue"
import DialogHeading from "@/components/DialogHeading.vue"
import IconWrapper from "@/components/IconWrapper.vue"
import Tab from "@/components/Tab.vue"
import TabList from "@/components/TabList.vue"
import Tabs from "@/components/Tabs.vue"
import { usePlugin } from "@/main"
import CodeImageTab from "./components/CodeImageTab.vue"
import CoverTab from "./components/CoverTab.vue"
import {
  activeTab,
  switchTab,
} from "./composables/useImageCreationState"

interface Props {
  visible: boolean
}

defineProps<Props>()

const emit = defineEmits<{
  (e: "update:visible", value: boolean): void
}>()

const plugin = usePlugin()
const t = (plugin.i18n as Record<string, any>).imageCreation as ImageCreationI18n

function close() {
  emit("update:visible", false)
}

function handleVisibleChange(value: boolean) {
  if (!value) close()
}
</script>

<style scoped lang="scss">
@use "./styles/index.scss";
</style>
