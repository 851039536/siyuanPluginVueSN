<!-- 虚拟滚动资源网格：只渲染可视区 ± overscan 行的卡片 -->
<template>
  <div
    ref="scroller"
    class="rm-vgrid"
    @scroll.passive="handleScroll"
  >
    <div
      class="rm-vgrid__spacer"
      :style="{ height: `${range.totalHeight}px` }"
    >
      <ul
        class="rm-vgrid__list"
        :style="listStyle"
      >
        <AssetCard
          v-for="item in visibleItems"
          :key="item.path"
          :i18n="i18n"
          :item="item"
          :selected="selected.has(item.path)"
          :build-src="buildSrc"
          :src-version="srcVersionFor(item.path)"
          :on-copy-path="onCopyPath"
          :on-copy-md-ref="onCopyMdRef"
          :on-open-folder="onOpenFolder"
          :on-locate="onLocate"
          :on-move="onMove"
          :on-preview="onPreview"
          :on-toggle-select="onToggleSelect"
          :on-rename="onRename"
          :on-delete="onDelete"
          :on-references="onReferences"
        />
      </ul>
    </div>
  </div>
</template>

<script setup lang="ts">
import type {
  AssetItem,
  ResourceManagerI18n,
} from "../types"
import {
  computed,
  onMounted,
  onUnmounted,
  ref,
} from "vue"
import {
  computeColumns,
  computeVirtualRange,
} from "../utils/assetList"
import AssetCard from "./AssetCard.vue"

const props = defineProps<Props>()
/** 卡片最小宽度（与 SCSS 中网格列宽下限一致） */
const MIN_CARD_WIDTH = 104
/** 卡片间距（与 SCSS 中 gap 一致，参与行高计算） */
const GRID_GAP = 8
/** 页脚固定高度（名称 + 元信息 + 内边距，见 AssetCard.scss） */
const CARD_FOOTER_HEIGHT = 40
/** 上下额外渲染行数 */
const OVERSCAN_ROWS = 2

interface Props {
  i18n: ResourceManagerI18n
  items: AssetItem[]
  /** 当前选中集合（与压缩/删除/导出共用） */
  selected: Set<string>
  /** 缩略图缓存破坏版本表 */
  srcVersions: Map<string, number>
  buildSrc: (path: string) => string
  onCopyPath: (path: string) => void
  onCopyMdRef: (path: string, isImage: boolean) => void
  onOpenFolder: (path: string) => void
  onLocate: (path: string) => void
  onMove: (path: string) => void
  onPreview: (item: AssetItem) => void
  onToggleSelect: (path: string) => void
  onRename: (item: AssetItem) => void
  onDelete: (item: AssetItem) => void
  onReferences: (item: AssetItem) => void
}

const scroller = ref<HTMLElement | null>(null)
const scrollTop = ref(0)
const viewportWidth = ref(0)
const viewportHeight = ref(0)

let observer: ResizeObserver | null = null

onMounted(() => {
  const el = scroller.value
  if (!el) return
  viewportWidth.value = el.clientWidth
  viewportHeight.value = el.clientHeight
  observer = new ResizeObserver(() => {
    viewportWidth.value = el.clientWidth
    viewportHeight.value = el.clientHeight
  })
  observer.observe(el)
})

onUnmounted(() => {
  observer?.disconnect()
  observer = null
})

const columns = computed(() => computeColumns(viewportWidth.value, MIN_CARD_WIDTH, GRID_GAP))

/** 单列宽度：扣除列间距后均分 */
const cardWidth = computed(() => {
  const cols = columns.value
  const usable = Math.max(0, viewportWidth.value - GRID_GAP * (cols - 1))
  return Math.max(MIN_CARD_WIDTH, Math.floor(usable / cols))
})

const rowHeight = computed(() => cardWidth.value + CARD_FOOTER_HEIGHT + GRID_GAP)

const range = computed(() => computeVirtualRange({
  scrollTop: scrollTop.value,
  viewportHeight: viewportHeight.value,
  rowHeight: rowHeight.value,
  columns: columns.value,
  totalItems: props.items.length,
  overscan: OVERSCAN_ROWS,
}))

const visibleItems = computed(() => props.items.slice(range.value.startIndex, range.value.endIndex))

const listStyle = computed(() => ({
  "transform": `translateY(${range.value.offsetY}px)`,
  "gridTemplateColumns": `repeat(${columns.value}, minmax(0, 1fr))`,
  "--rm-card-w": `${cardWidth.value}px`,
}))

function handleScroll(event: Event) {
  scrollTop.value = (event.target as HTMLElement).scrollTop
}

function srcVersionFor(path: string): number {
  return props.srcVersions.get(path) ?? 0
}
</script>

<style scoped lang="scss">
@use "../styles/VirtualAssetGrid.scss";
</style>
