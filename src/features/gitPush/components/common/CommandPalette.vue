<!-- gitPush 命令面板：Ctrl+Shift+P 打开，搜索并执行全局动作 / 视图切换 / 项目定位 -->
<template>
  <!-- Teleport 到 body：面板与卡片都有 overflow / 层级裁剪，浮层必须脱离 -->
  <Teleport to="body">
    <!-- 外壳（遮罩 / 定位 / 层级 / Esc / 焦点 / 过渡）由共享 Dialog 承担；命令面板无标题栏 -->
    <Dialog
      class="gp-cmd"
      position="top"
      :visible="true"
      :show-header="false"
      :closable="false"
      :dismissable-mask="true"
      :aria-label="i18n.commandPaletteTitle"
      @update:visible="requestClose"
    >
      <div class="gp-cmd-input-row">
        <Icon
          icon="mdi:magnify"
          height="14"
          class="gp-cmd-search-icon"
        />
        <input
          ref="inputEl"
          v-model="query"
          class="gp-cmd-input"
          type="text"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded="true"
          :aria-controls="listboxId"
          :aria-activedescendant="activeDescendant"
          :aria-label="i18n.commandPalettePlaceholder"
          :placeholder="i18n.commandPalettePlaceholder"
          autocomplete="off"
          spellcheck="false"
          autofocus
        >
        <kbd class="gp-cmd-esc">Esc</kbd>
      </div>

      <ul
        ref="listEl"
        :id="listboxId"
        class="gp-cmd-list"
        role="listbox"
        :aria-label="i18n.commandPaletteTitle"
      >
        <template
          v-for="section in sections"
          :key="section.key"
        >
          <li
            v-if="section.label"
            class="gp-cmd-group"
            role="presentation"
          >{{ section.label }}</li>
          <li
            v-for="item in section.items"
            :key="item.command.id"
            role="presentation"
          >
            <button
              :id="optionId(item.index)"
              type="button"
              class="gp-cmd-item"
              :class="{ 'is-active': item.index === activeIndex }"
              role="option"
              :aria-selected="item.index === activeIndex"
              tabindex="-1"
              @mousemove="setActive(item.index)"
              @click="execute(item.command)"
            >
              <Icon
                v-if="item.command.icon"
                :icon="item.command.icon"
                height="14"
                class="gp-cmd-item-icon"
              />
              <span class="gp-cmd-item-title">{{ item.command.title }}</span>
              <kbd
                v-if="item.command.shortcut"
                class="gp-cmd-item-key"
              >{{ item.command.shortcut }}</kbd>
            </button>
          </li>
        </template>
        <li
          v-if="visible.length === 0"
          class="gp-cmd-empty"
          role="presentation"
        >{{ i18n.commandPaletteEmpty }}</li>
      </ul>

      <template #footer>
        <div class="gp-cmd-footer">
          <span>{{ truncatedCount > 0 ? tf("commandPaletteTruncated", truncatedCount) : i18n.commandPaletteFooterHint }}</span>
        </div>
      </template>
    </Dialog>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue"
import { Icon } from "@iconify/vue"
import Dialog from "@/components/Dialog.vue"
import { filterCommands, moveSelection, type PaletteCommand } from "../../utils/commandPalette"
import { fmtTemplate } from "../../utils/i18nFormat"

const props = defineProps<{
  i18n: Record<string, any>
  commands: PaletteCommand[]
}>()

const emit = defineEmits<{
  close: []
}>()

/** 最多渲染的结果数：项目很多时空查询不会堆出几百个节点；继续输入可缩小到任意一条 */
const MAX_VISIBLE = 100
const listboxId = "gp-command-listbox"

const query = ref("")
const activeIndex = ref(0)
const inputEl = ref<HTMLInputElement | null>(null)
const listEl = ref<HTMLElement | null>(null)

/** 打开面板前的焦点元素：未执行命令直接关闭时归还焦点（执行命令则交给动作自己处理） */
let opener: HTMLElement | null = null
let executed = false

function tf(key: string, ...args: (string | number)[]): string {
  return fmtTemplate(props.i18n[key] as string, ...args)
}

const allMatches = computed(() => filterCommands(props.commands, query.value))
const visible = computed(() => allMatches.value.slice(0, MAX_VISIBLE))
const truncatedCount = computed(() => Math.max(0, allMatches.value.length - MAX_VISIBLE))
/** 空查询按分组展示；输入后按匹配分从高到低平铺（分组顺序固定，会影响最佳匹配的排序） */
const grouped = computed(() => query.value.trim() === "")

interface PaletteSection {
  key: string
  label?: string
  items: { command: PaletteCommand, index: number }[]
}

const sections = computed<PaletteSection[]>(() => {
  if (!grouped.value) {
    return [{
      key: "flat",
      items: visible.value.map((command, index) => ({ command, index })),
    }]
  }
  const result: PaletteSection[] = []
  let lastGroup = ""
  visible.value.forEach((command, index) => {
    if (command.group !== lastGroup) {
      lastGroup = command.group
      result.push({ key: `group:${command.group}`, label: command.groupLabel, items: [] })
    }
    result[result.length - 1]!.items.push({ command, index })
  })
  return result
})

function optionId(index: number): string {
  return `gp-command-option-${index}`
}

const activeDescendant = computed(() =>
  visible.value.length > 0 ? optionId(activeIndex.value) : undefined,
)

function setActive(index: number): void {
  if (index !== activeIndex.value) activeIndex.value = index
}

/** 查询变化：回到第一条并回到列表顶部；列表缩短时把选中收敛到末条 */
watch(query, () => {
  activeIndex.value = 0
  void nextTick(() => {
    if (listEl.value) listEl.value.scrollTop = 0
  })
})

watch(
  () => visible.value.length,
  (length) => {
    if (activeIndex.value >= length) activeIndex.value = Math.max(0, length - 1)
  },
)

/** 键盘移动时保持选中项可见（鼠标滚动后选中仍能滚回视口） */
watch(activeIndex, () => {
  void nextTick(() => {
    listEl.value?.querySelector<HTMLElement>(".gp-cmd-item.is-active")?.scrollIntoView({ block: "nearest" })
  })
})

/**
 * 键盘处理挂在 document 上（面板是模态的）：即使点击列表空白处导致焦点离开输入框，
 * 方向键 / Enter / Esc 仍然有效。IME 组字期间的 Enter 用于确认候选词，不能当成「执行」。
 */
function handleKeydown(event: KeyboardEvent): void {
  if (event.key === "Escape") {
    event.preventDefault()
    event.stopPropagation()
    requestClose()
    return
  }
  if (event.isComposing) return
  if (event.key === "ArrowDown") {
    event.preventDefault()
    activeIndex.value = moveSelection(activeIndex.value, 1, visible.value.length)
    return
  }
  if (event.key === "ArrowUp") {
    event.preventDefault()
    activeIndex.value = moveSelection(activeIndex.value, -1, visible.value.length)
    return
  }
  if (event.key === "Enter") {
    event.preventDefault()
    const command = visible.value[activeIndex.value]
    if (command) execute(command)
  }
}

function execute(command: PaletteCommand): void {
  executed = true
  emit("close")
  command.run()
}

function requestClose(): void {
  emit("close")
}

onMounted(() => {
  opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
  document.addEventListener("keydown", handleKeydown)
  void nextTick(() => {
    inputEl.value?.focus()
  })
})

onBeforeUnmount(() => {
  document.removeEventListener("keydown", handleKeydown)
  if (executed) return
  if (opener?.isConnected) opener.focus()
})
</script>

<style lang="scss">
@use "../../styles/CommandPalette.scss";
</style>
