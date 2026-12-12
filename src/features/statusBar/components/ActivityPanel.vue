<!--
  状态栏「文档动态」：监控 chip + 历史抽屉 + 底部居中 Toast。

  chip 常驻显示最近动作（新增/删除/移动/重命名/修改），点击打开最近变更列表；
  结构变更由 useDocActivity 聚合为一条 Toast。监控项显隐由父级 visibleMonitors 控制。
-->
<script setup lang="ts">
import type { StatusBarI18n } from "../composables/useStatusBar"
import type { Plugin } from "siyuan"
import { ref } from "vue"
import Drawer from "@/components/Drawer.vue"
import Tag from "@/components/Tag.vue"
import Toast from "@/components/Toast.vue"
import { useDocActivity } from "../composables/useDocActivity"
import MonitorItem from "./MonitorItem.vue"

const props = defineProps<{
  i18n: StatusBarI18n
  plugin: Plugin
}>()

const { i18n } = props

const {
  rows,
  latestLabel,
  activityTip,
  toastMessages,
  handleToastUpdate,
} = useDocActivity(props.plugin, i18n)

const drawerVisible = ref(false)
</script>

<template>
  <MonitorItem
    item-class="action-item activity-item"
    :title="activityTip"
    @click="drawerVisible = true"
  >
    {{ latestLabel }}
  </MonitorItem>

  <Teleport to="body">
    <Drawer
      v-model:visible="drawerVisible"
      :header="i18n.activityTitle"
      :aria-label="i18n.activityTitle"
      :close-label="i18n.activityClose"
      position="right"
      size="medium"
    >
      <div class="activity-drawer">
        <div
          v-if="rows.length === 0"
          class="activity-empty"
        >
          {{ i18n.activityEmpty }}
        </div>
        <ul
          v-else
          class="activity-list"
        >
          <li
            v-for="row in rows"
            :key="row.key"
            class="activity-row"
          >
            <span class="activity-row__time">{{ row.time }}</span>
            <Tag
              size="xsmall"
              :variant="row.tagVariant"
            >
              {{ row.label }}
            </Tag>
            <span
              class="activity-row__desc"
              :title="row.description"
            >{{ row.description }}</span>
          </li>
        </ul>
      </div>
    </Drawer>

    <Toast
      class="activity-toast"
      :messages="toastMessages"
      position="bottom-center"
      size="small"
      :close-label="i18n.activityClose"
      :aria-label="i18n.activityTitle"
      @update:messages="handleToastUpdate"
    />
  </Teleport>
</template>

<style scoped lang="scss">
@use "../styles/activity.scss";
</style>
