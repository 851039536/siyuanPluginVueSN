<!-- 文档列表视图 - 结果栏 + 平台快捷过滤 + 列表渲染 + 分批滚动加载 -->
<template>
  <div class="tab-panel doc-list-panel">
    <!-- 结果栏：计数 / 统计筛选标签 / 排序（在滚动区外，天然吸顶） -->
    <ResultBar
      :has-queried="queryState.hasQueried"
      :status="queryState.status"
      :count="queryState.results.length"
      :truncated="queryState.truncated"
      :attributes-incomplete="queryState.attributesIncomplete"
      :error-message="queryState.errorMessage"
      :stats-filter="statsFilter"
      :sort-field="filterOptions.sortField"
      :sort-order="filterOptions.sortOrder"
      :i18n="i18n"
      @sort-change="(field) => $emit('sortChange', field)"
      @toggle-sort-order="$emit('toggleSortOrder')"
      @clear-stats-filter="$emit('clearStatsFilter')"
    />

    <!-- 平台快捷过滤：单行横滚 chips，未发布至所选平台的文档 -->
    <PlatformFilterBar
      v-if="visiblePlatforms.length > 0"
      :platforms="visiblePlatforms"
      :active-id="activePlatformFilter"
      :active-name="activePlatformName"
      :counts="platformUnpublishedCounts"
      :i18n="i18n"
      @select="(id) => $emit('selectPlatform', id)"
    />

    <!-- 文档列表（独立滚动区） -->
    <div class="doc-list-container">
      <div
        v-if="queryState.status === 'loading'"
        class="list-state"
      >
        <Icon
          icon="mdi:loading"
          :size="32"
          class="list-state__loading"
        />
        <span>{{ i18n.loadingDocs }}</span>
      </div>

      <div
        v-else-if="queryState.status === 'idle' && !queryState.hasQueried"
        class="list-state"
      >
        <Message severity="secondary">
          {{ i18n.idleHint }}
        </Message>
        <p class="list-state__hint">
          {{ i18n.idleHintSub }}
        </p>
      </div>

      <template v-else-if="queryState.results.length > 0">
        <DocListItem
          v-for="doc in visibleDocs"
          :key="doc.id"
          v-memo="[doc.id, doc.title, doc.wordCount, doc.updated, doc.depth, doc.refCount, doc.imageCount, doc.bookmark, doc.notebookName, doc.hpath, doc.unpublishedPlatforms]"
          :doc="doc"
          :i18n="i18n"
          @open="$emit('open', $event)"
          @attrs="$emit('attrs', $event)"
        />
        <div
          v-if="hasMoreDocs"
          ref="sentinelRef"
          class="load-more-sentinel"
        >
          <Icon
            v-if="isLoadingMore"
            icon="mdi:loading"
            :size="16"
            class="load-more__loading"
          />
          <span
            v-else
            class="load-more-text"
          >{{ loadMoreText }}</span>
        </div>
      </template>

      <div
        v-else-if="queryState.status === 'empty'"
        class="list-state"
      >
        <Message :severity="emptySeverity">
          {{ emptyMessage }}
        </Message>
        <p
          v-if="!activePlatformFilter"
          class="list-state__hint"
        >
          {{ i18n.noMatchHint }}
        </p>
      </div>

      <div
        v-else-if="queryState.status === 'error'"
        class="list-state"
      >
        <Message severity="error">
          {{ queryState.errorMessage }}
        </Message>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import type {
  DocI18n,
  FilterOptions,
  PlatformMeta,
  QueryState,
} from "../../types/index"
import { Icon } from "@iconify/vue"
import {
  computed,
  onBeforeUnmount,
  ref,
  watch,
} from "vue"
import Message from "@/components/Message.vue"
import DocListItem from "./DocListItem.vue"
import PlatformFilterBar from "./PlatformFilterBar.vue"
import ResultBar from "./ResultBar.vue"

interface Props {
  queryState: QueryState
  filterOptions: FilterOptions
  statsFilter: string
  /** 平台过滤（空串表示未过滤），用于空态差异化文案 */
  activePlatformFilter: string
  /** 当前过滤平台的显示名称 */
  activePlatformName: string
  /** 可见平台列表（过滤栏 chips，不含隐藏平台） */
  visiblePlatforms: Pick<PlatformMeta, "id" | "name">[]
  /** 各平台待补发文档数（过滤栏 badge） */
  platformUnpublishedCounts: Record<string, number>
  i18n: DocI18n
}

const props = defineProps<Props>()

defineEmits<{
  (e: "open", docId: string): void
  (e: "attrs", docId: string): void
  (e: "sortChange", field: string): void
  (e: "toggleSortOrder"): void
  (e: "clearStatsFilter"): void
  (e: "selectPlatform", platformId: string): void
}>()

// 分批渲染：避免一次渲染上千个 DocListItem 导致卡顿
const PAGE_SIZE = 50
const visibleCount = ref(PAGE_SIZE)
const isLoadingMore = ref(false)
const sentinelRef = ref<HTMLElement | null>(null)
let observer: IntersectionObserver | null = null

const visibleDocs = computed(() => props.queryState.results.slice(0, visibleCount.value))
const hasMoreDocs = computed(() => visibleCount.value < props.queryState.results.length)

/** 空态文案：平台过滤下语义为「该平台已全部发布」 */
const emptyMessage = computed(() =>
  props.activePlatformFilter
    ? (props.i18n.allPublishedTo || "").replace("{platform}", props.activePlatformName)
    : props.i18n.noMatch,
)

/** 分批加载提示（已渲染数 / 总数） */
const loadMoreText = computed(() =>
  (props.i18n.loadMore || "")
    .replace("{shown}", String(visibleCount.value))
    .replace("{total}", String(props.queryState.results.length)),
)

/** 空态语义色：平台过滤已清空时为成功（绿），否则中性 */
const emptySeverity = computed<"success" | "secondary">(() =>
  props.activePlatformFilter ? "success" : "secondary",
)

function loadMore() {
  if (hasMoreDocs.value && !isLoadingMore.value) {
    isLoadingMore.value = true
    // 用 requestAnimationFrame 避免阻塞主线程
    requestAnimationFrame(() => {
      visibleCount.value = Math.min(visibleCount.value + PAGE_SIZE, props.queryState.results.length)
      isLoadingMore.value = false
    })
  }
}

// 当查询结果变化时重置可见数量
watch(() => props.queryState.results, () => {
  visibleCount.value = PAGE_SIZE
})

function setupObserver() {
  if (observer) observer.disconnect()
  observer = new IntersectionObserver(
    (entries) => {
      if (entries[0]?.isIntersecting) {
        loadMore()
      }
    },
    { rootMargin: "200px" },
  )
  // Vue watch 触发时 DOM 已更新，直接观察
  if (sentinelRef.value) {
    observer.observe(sentinelRef.value)
  }
}

// 哨兵元素挂载后启动观察；元素被移除时断开旧 observer，避免面板存活期内累积失效实例
watch(sentinelRef, (el) => {
  if (el) {
    setupObserver()
  } else if (observer) {
    observer.disconnect()
    observer = null
  }
})

onBeforeUnmount(() => {
  if (observer) {
    observer.disconnect()
    observer = null
  }
})
</script>

<style lang="scss" scoped>
@use "../../styles/panel.scss";
@use "../../styles/DocListView.scss";
</style>
