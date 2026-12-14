<!-- 速记 — Tab 导航栏（下划线式，支持方向键/Home/End 切换与条目计数） -->
<template>
  <nav
    ref="navRef"
    class="panel-tabs"
    role="tablist"
    :aria-label="i18n.title"
  >
    <button
      v-for="(tab, index) in QUICK_NOTE_TABS"
      :id="`qn-tab-${tab.key}`"
      :key="tab.key"
      type="button"
      class="panel-tab"
      role="tab"
      :class="{ 'panel-tab--active': active === tab.key }"
      :aria-selected="active === tab.key"
      :aria-controls="active === tab.key ? `qn-tabpanel-${tab.key}` : undefined"
      :tabindex="active === tab.key ? 0 : -1"
      @click="emit('update:active', tab.key)"
      @keydown="handleKeydown($event, index)"
    >
      {{ i18n[tab.labelKey] }}
      <!-- 条目计数徽标（数据未就绪或为 0 时不渲染） -->
      <span
        v-if="counts[tab.key] > 0"
        class="panel-tab__count"
        aria-hidden="true"
      >{{ counts[tab.key] }}</span>
    </button>
  </nav>
</template>

<script setup lang="ts">
import type {
  QuickNoteI18n,
  QuickNoteTabKey,
} from "../../types"
import { ref } from "vue"
import { QUICK_NOTE_TABS } from "../../types"

defineProps<{
  i18n: QuickNoteI18n
  /** 当前激活 Tab */
  active: QuickNoteTabKey
  /** 各 Tab 计数（0 不显示徽标） */
  counts: Record<QuickNoteTabKey, number>
}>()

const emit = defineEmits<{
  "update:active": [key: QuickNoteTabKey]
}>()

const navRef = ref<HTMLElement | null>(null)

/**
 * Tab 键盘导航（左右方向键循环、Home/End 跳首尾）：切换后把焦点移到目标 Tab
 * 焦点通过容器内 DOM 查询取得（v-for 内的按钮无需维护 ref 数组）
 */
const handleKeydown = (event: KeyboardEvent, index: number): void => {
  const last = QUICK_NOTE_TABS.length - 1
  let next = -1
  if (event.key === "ArrowRight") next = index === last ? 0 : index + 1
  else if (event.key === "ArrowLeft") next = index === 0 ? last : index - 1
  else if (event.key === "Home") next = 0
  else if (event.key === "End") next = last
  else return
  event.preventDefault()
  const target = QUICK_NOTE_TABS[next]
  if (!target) return
  emit("update:active", target.key)
  navRef.value?.querySelectorAll<HTMLElement>(".panel-tab")[next]?.focus()
}
</script>

<style scoped lang="scss">
@use "../../styles/PanelTabs.scss";
</style>
