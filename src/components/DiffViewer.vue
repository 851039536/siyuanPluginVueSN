<!-- 只读文本差异查看器：统一/分栏切换、增删统计与思源明暗主题适配 -->
<template>
  <div
    class="diff-preview"
    :class="{ 'diff-preview--compact': compact }"
  >
    <div
      v-if="compact"
      class="diff-toolbar diff-toolbar--compact"
    >
      <span class="diff-stats">
        <span class="stat-added">+{{ diffStats.addCount }}</span>
        <span class="stat-removed">-{{ diffStats.removeCount }}</span>
      </span>
    </div>
    <div
      v-else
      class="diff-toolbar"
    >
      <div class="diff-toolbar-left">
        <span
          v-if="title"
          class="diff-toolbar-title"
        >{{ title }}</span>
        <span class="diff-stats">
          <span class="stat-added">+{{ diffStats.addCount }}</span>
          <span class="stat-removed">-{{ diffStats.removeCount }}</span>
        </span>
      </div>
      <div class="diff-toolbar-right">
        <div class="diff-mode-toggle">
          <Button
            :variant="diffMode === 'unified' ? 'primary' : 'ghost'"
            text
            size="xsmall"
            :title="unifiedTitle"
            :aria-pressed="diffMode === 'unified'"
            @click="diffMode = 'unified'"
          >
            {{ unifiedLabel }}
          </Button>
          <Button
            :variant="diffMode === 'split' ? 'primary' : 'ghost'"
            text
            size="xsmall"
            :title="splitTitle"
            :aria-pressed="diffMode === 'split'"
            @click="diffMode = 'split'"
          >
            {{ splitLabel }}
          </Button>
        </div>
      </div>
    </div>
    <div
      class="diff-viewer-wrapper"
      :class="{ 'is-dark': isDarkTheme }"
    >
      <Diff
        class="diff-viewer"
        :mode="diffMode"
        :theme="isDarkTheme ? 'dark' : 'light'"
        language="plaintext"
        :prev="beforeText"
        :current="afterText"
        :folding="false"
        :virtual-scroll="false"
        :render-added="true"
        :render-removed="true"
        :hide-line-numbers="false"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import DiffMatchPatch from "diff-match-patch"
import {
  computed,
  onMounted,
  onUnmounted,
  ref,
} from "vue"
import { Diff } from "vue-diff"
import "vue-diff/dist/index.css"
import Button from "@/components/Button.vue"

interface Props {
  beforeText: string
  afterText: string
  title?: string
  unifiedLabel?: string
  splitLabel?: string
  unifiedTitle?: string
  splitTitle?: string
  initialMode?: "unified" | "split"
  /** 紧凑模式只保留增删统计，供空间受限的确认弹窗使用 */
  compact?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  title: "",
  unifiedLabel: "合并",
  splitLabel: "分栏",
  unifiedTitle: "合并视图",
  splitTitle: "分栏视图",
  initialMode: "unified",
  compact: false,
})

const diffMode = ref<"unified" | "split">(props.initialMode)
const isDarkTheme = ref(false)

function checkTheme(): void {
  isDarkTheme.value = document.documentElement.getAttribute("data-theme-mode") === "dark"
}

let observer: MutationObserver | null = null
let themeCheckRaf: number | null = null

onMounted(() => {
  checkTheme()
  observer = new MutationObserver(() => {
    if (themeCheckRaf !== null) return
    themeCheckRaf = requestAnimationFrame(() => {
      themeCheckRaf = null
      checkTheme()
    })
  })
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme-mode"],
  })
})

onUnmounted(() => {
  observer?.disconnect()
  if (themeCheckRaf !== null) {
    cancelAnimationFrame(themeCheckRaf)
    themeCheckRaf = null
  }
})

const dmp = new DiffMatchPatch()

const diffStats = computed(() => {
  const diffs = dmp.diff_main(props.beforeText, props.afterText)
  let addCount = 0
  let removeCount = 0
  for (const [op, text] of diffs) {
    if (op === 1) addCount += text.length
    if (op === -1) removeCount += text.length
  }
  return { addCount, removeCount }
})
</script>

<style scoped lang="scss">
@use "./styles/DiffViewer.scss";
</style>
