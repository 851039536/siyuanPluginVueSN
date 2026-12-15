<!-- 单词阅读功能 - 面板标题栏 -->
<template>
  <div class="panel-header-wrapper">
    <div class="panel-header">
      <!-- 面板标题："单词阅读"（独立浮动窗口内隐藏：窗口页签标题已标识功能名，避免重复字样） -->
      <h4
        v-if="!floating"
        class="panel-title"
      >
        <span>{{ t.panelTitle }}</span>
      </h4>
      <!-- 头部操作区：添加/刷新/在独立窗口打开/打开存储文件 -->
      <div class="header-actions">
        <Button
          variant="ghost"
          size="xsmall"
          icon="add"
          :title="t.addCard"
          @click="$emit('addCard')"
        />
        <Button
          variant="ghost"
          size="xsmall"
          icon="refresh"
          :title="t.refresh"
          @click="$emit('refresh')"
        />
        <!-- 在独立窗口打开（经 __flashcardReading 的 FlashcardTabManager 调度；浮动窗口内隐藏） -->
        <Button
          v-if="!floating"
          variant="ghost"
          size="xsmall"
          icon="openInNew"
          :title="t.openInWindow"
          @click="$emit('openWindow')"
        />
        <Button
          v-if="!isMobile"
          variant="ghost"
          size="xsmall"
          icon="folder-open-outline"
          :title="storagePath"
          @click="openPath"
        />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { Plugin } from "siyuan"
import type { I18n } from "../types"
import { showMessage } from "siyuan"
import { computed } from "vue"
import Button from "@/components/Button.vue"
import { getElectronModules } from "@/utils/nodeModules"
import { isMobileFrontend } from "@/utils/platform"
import { resolvePluginDataDirSync } from "@/utils/pluginDataDir"
import { useI18n } from "../composables/useI18n"
import { STORAGE_KEY } from "../types/storage"

const props = withDefaults(
  defineProps<{
    i18n: I18n
    plugin: Plugin
    /** 独立浮动窗口形态：隐藏重复标题与"在独立窗口打开"按钮 */
    floating?: boolean
  }>(),
  {
    floating: false,
  },
)

defineEmits<{
  addCard: []
  refresh: []
  openWindow: []
}>()

const t = useI18n(props.i18n)

/** 移动端无 Electron shell，隐藏「打开存储目录」入口 */
const isMobile = isMobileFrontend()

const storagePath = computed(() => {
  const base = resolvePluginDataDirSync(props.plugin)
  return base
    ? `${base}/${STORAGE_KEY}`
    : `data/storage/petal/${props.plugin.name}/${STORAGE_KEY}`
})

const openPath = async () => {
  const electron = getElectronModules()
  if (!electron) {
    showMessage(t.value.openFileFailed, 2000, "error")
    return
  }
  try {
    await electron.shell.openPath(storagePath.value)
  } catch {
    showMessage(t.value.openFileFailed, 2000, "error")
  }
}
</script>

<style scoped lang="scss">
@use '../styles/PanelHeader.scss';
</style>
