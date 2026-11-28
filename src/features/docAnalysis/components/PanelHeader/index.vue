<!-- 文档分析面板顶栏 - Tab 切换 + 浮动窗口/设置/分析动作 -->
<template>
  <div class="panel-header">
    <!-- 主 Tab：统计 / 文档列表 / 排版（受控 value；非 lazy 以保留各面板内部状态） -->
    <Tabs
      :value="activeTab"
      size="xsmall"
      class="panel-header__tabs"
      @update:value="handleTabChange"
    >
      <TabList>
        <Tab
          v-for="tab in TABS"
          :key="tab.key"
          :value="tab.key"
        >
          <Icon :icon="tab.icon" />
          {{ i18n[tab.labelKey] }}
        </Tab>
      </TabList>
    </Tabs>

    <!-- 右侧动作区：浮动窗口（浮动窗口内隐藏）/ 设置 / 分析 -->
    <div class="panel-header__actions">
      <Button
        v-if="!isFloating"
        variant="ghost"
        size="xsmall"
        dense
        icon="openInNew"
        :title="i18n.openFloatingWindow"
        @click="emit('openFloating')"
      />
      <Button
        variant="ghost"
        size="xsmall"
        dense
        icon="cogOutline"
        :title="i18n.settings"
        @click="emit('openSettings')"
      />
      <Button
        variant="primary"
        size="xsmall"
        icon="play"
        :loading="statsLoading"
        @click="emit('analyze')"
      >
        {{ statsLoading ? i18n.analyzing : i18n.analyze }}
      </Button>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { DocI18n, DocI18nKey, DocTabKey } from "../../types/index"
import { Icon } from "@iconify/vue"
import Button from "@/components/Button.vue"
import Tab from "@/components/Tab.vue"
import TabList from "@/components/TabList.vue"
import Tabs from "@/components/Tabs.vue"

interface Props {
  /** 当前激活 Tab */
  activeTab: DocTabKey
  /** 统计加载态（分析按钮 loading） */
  statsLoading: boolean
  /** 是否运行在独立浮动窗口（隐藏「在独立窗口打开」按钮） */
  isFloating: boolean
  /** docAnalysis 分片 i18n */
  i18n: DocI18n
}

defineProps<Props>()

const emit = defineEmits<{
  (e: "update:activeTab", value: DocTabKey): void
  (e: "analyze"): void
  (e: "openSettings"): void
  (e: "openFloating"): void
}>()

interface TabDef {
  key: DocTabKey
  /** Tab 文案的 i18n 键 */
  labelKey: DocI18nKey
  icon: string
}

/** Tab 元数据（新增 Tab 只需在此加一项） */
const TABS: TabDef[] = [
  { key: "stats", labelKey: "tabStats", icon: "mdi:chart-bar" },
  { key: "list", labelKey: "tabList", icon: "mdi:format-list-bulleted" },
  { key: "publish", labelKey: "tabPublish", icon: "mdi:brush" },
]

/** 共享 Tabs 载荷为 string | number，收敛回 DocTabKey 后交父层回写 */
function handleTabChange(value: string | number) {
  emit("update:activeTab", value as DocTabKey)
}
</script>

<style lang="scss" scoped>
@use "../../styles/PanelHeader.scss";
</style>
