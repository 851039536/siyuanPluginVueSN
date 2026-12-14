<!-- 速记 — 面板头部（拖拽把手 + 定位菜单 + 最小化/关闭） -->
<template>
  <div
    class="panel-header"
    @pointerdown="emit('drag', $event)"
  >
    <h3 class="panel-title">
      <IconWrapper
        name="quickNote"
        :size="14"
        class="panel-title__icon"
      />
      {{ i18n.title }}
    </h3>
    <div class="header-actions">
      <!-- 预设位置菜单（disclosure + menu 键盘语义，Esc/外点关闭并归还焦点） -->
      <div
        ref="menuWrapRef"
        class="position-menu-wrap"
      >
        <Button
          ref="triggerRef"
          class="qn-position-trigger"
          variant="ghost"
          size="xsmall"
          icon="layoutGrid"
          :title="i18n.position"
          aria-haspopup="menu"
          :aria-expanded="menuOpen"
          @click="toggleMenu"
          @keydown="handleTriggerKeydown"
        />
        <div
          v-if="menuOpen"
          ref="menuRef"
          class="position-menu"
          role="menu"
          :aria-label="i18n.position"
          @keydown="handleMenuKeydown"
          @keydown.tab="closeMenu()"
        >
          <button
            v-for="p in QUICK_NOTE_POSITIONS"
            :key="p"
            type="button"
            class="position-menu__item"
            role="menuitemradio"
            :aria-checked="position === p"
            :class="{ 'position-menu__item--active': position === p }"
            @click="choosePosition(p)"
          >
            {{ i18n[POSITION_LABEL_KEYS[p]] }}
          </button>
        </div>
      </div>
      <!-- 最小化按钮 -->
      <Button
        variant="ghost"
        size="xsmall"
        :icon="collapseIcon"
        :title="i18n.minimize"
        :aria-label="i18n.minimize"
        @click="emit('minimize')"
      />
      <!-- 关闭按钮 -->
      <Button
        variant="ghost"
        size="xsmall"
        icon="close"
        :title="i18n.close"
        :aria-label="i18n.close"
        @click="emit('close')"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import type { IconKey } from "@/config/icons"
import type {
  QuickNoteI18n,
  QuickNotePlacement,
  QuickNotePosition,
} from "../../types"
import {
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
} from "vue"
import Button from "@/components/Button.vue"
import IconWrapper from "@/components/IconWrapper.vue"
import {
  POSITION_LABEL_KEYS,
  QUICK_NOTE_POSITIONS,
} from "../../types"

const props = defineProps<{
  i18n: QuickNoteI18n
  /** 当前定位模式（预设项高亮；custom 无高亮） */
  position: QuickNotePlacement
  /** 收起按钮的方向图标（由父层按当前位置派生） */
  collapseIcon: IconKey
}>()

const emit = defineEmits<{
  drag: [event: PointerEvent]
  minimize: []
  close: []
  selectPosition: [position: QuickNotePosition]
}>()

/** 菜单开合 */
const menuOpen = ref(false)
const menuWrapRef = ref<HTMLElement | null>(null)
const menuRef = ref<HTMLElement | null>(null)
const triggerRef = ref<InstanceType<typeof Button> | null>(null)

/** 菜单项 DOM（数量固定为 5，无需维护 ref 数组） */
const menuItems = (): HTMLButtonElement[] =>
  Array.from(menuRef.value?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]') ?? [])

/** 当前定位对应的菜单项索引（custom 或无匹配时为 0） */
const activeIndex = (): number => {
  const index = QUICK_NOTE_POSITIONS.indexOf(props.position as QuickNotePosition)
  return index >= 0 ? index : 0
}

/** 聚焦第 index 项（循环取模） */
const focusItem = (index: number): void => {
  const items = menuItems()
  if (items.length === 0) return
  const next = ((index % items.length) + items.length) % items.length
  items[next]?.focus()
}

const openMenu = async (): Promise<void> => {
  menuOpen.value = true
  await nextTick()
  focusItem(activeIndex())
}

const closeMenu = (returnFocus = false): void => {
  if (!menuOpen.value) return
  menuOpen.value = false
  if (returnFocus) void nextTick(() => triggerRef.value?.focus())
}

const toggleMenu = (): void => {
  if (menuOpen.value) {
    closeMenu(true)
  } else {
    void openMenu()
  }
}

const choosePosition = (position: QuickNotePosition): void => {
  emit("selectPosition", position)
  closeMenu(true)
}

/** 触发键：↓ 展开并聚焦首项（Enter/Space 走原生 click，避免双触发） */
const handleTriggerKeydown = (event: KeyboardEvent): void => {
  if (event.key !== "ArrowDown") return
  event.preventDefault()
  if (menuOpen.value) {
    focusItem(activeIndex())
  } else {
    void openMenu()
  }
}

/** 菜单键：↑↓ 循环、Home/End 跳首末、Esc 关闭并归还焦点 */
const handleMenuKeydown = (event: KeyboardEvent): void => {
  const items = menuItems()
  if (items.length === 0) return
  const current = items.indexOf(document.activeElement as HTMLButtonElement)
  const last = items.length - 1
  let next = -1
  if (event.key === "ArrowDown") next = current >= last ? 0 : current + 1
  else if (event.key === "ArrowUp") next = current <= 0 ? last : current - 1
  else if (event.key === "Home") next = 0
  else if (event.key === "End") next = last
  else if (event.key === "Escape") {
    event.preventDefault()
    closeMenu(true)
    return
  }
  if (next < 0) return
  event.preventDefault()
  focusItem(next)
}

/** 点击菜单外关闭（不归还焦点，焦点去点击目标） */
const handleWindowClick = (event: MouseEvent): void => {
  if (!menuOpen.value) return
  if (menuWrapRef.value?.contains(event.target as Node)) return
  closeMenu()
}

onMounted(() => {
  window.addEventListener("click", handleWindowClick)
})

onBeforeUnmount(() => {
  window.removeEventListener("click", handleWindowClick)
})
</script>

<style scoped lang="scss">
@use "../../styles/PanelHeader.scss";
</style>
