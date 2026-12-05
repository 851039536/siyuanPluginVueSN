<!-- 资源工具栏：关键词搜索 + 大类筛选 + 排序 + 快速过滤 -->
<template>
  <div class="rm-toolbar">
    <div class="rm-toolbar__search">
      <IconWrapper
        name="magnify"
        :size="13"
      />
      <input
        :value="query"
        type="text"
        :placeholder="i18n.searchPlaceholder"
        @input="emit('update:query', ($event.target as HTMLInputElement).value)"
      >
      <button
        v-if="query"
        class="rm-toolbar__clear"
        :title="i18n.clearFilters"
        @click="emit('update:query', '')"
      >
        <IconWrapper
          name="close"
          :size="12"
        />
      </button>
    </div>

    <div class="rm-toolbar__row">
      <select
        class="rm-toolbar__select"
        :value="kind"
        :title="i18n.allKinds"
        @change="emit('update:kind', ($event.target as HTMLSelectElement).value as AssetKind | 'all')"
      >
        <option value="all">
          {{ i18n.allKinds }}
        </option>
        <option
          v-for="item in ASSET_KINDS"
          :key="item"
          :value="item"
        >
          {{ kindLabel(item) }}
        </option>
      </select>

      <select
        class="rm-toolbar__select"
        :value="sortBy"
        :title="i18n.sortBy"
        @change="emit('update:sortBy', ($event.target as HTMLSelectElement).value as AssetSortBy)"
      >
        <option value="name">
          {{ i18n.sortName }}
        </option>
        <option value="size">
          {{ i18n.sortSize }}
        </option>
        <option value="refCount">
          {{ i18n.sortRefCount }}
        </option>
        <option value="mtime">
          {{ i18n.sortUpdated }}
        </option>
      </select>

      <button
        class="rm-toolbar__dir"
        :title="sortDir === 'asc' ? i18n.sortAsc : i18n.sortDesc"
        @click="emit('update:sortDir', sortDir === 'asc' ? 'desc' : 'asc')"
      >
        {{ sortDir === "asc" ? "↑" : "↓" }}
      </button>
    </div>

    <div class="rm-toolbar__row rm-toolbar__row--filters">
      <button
        class="rm-chip"
        :class="{ 'is-active': onlyUnreferenced }"
        @click="emit('update:onlyUnreferenced', !onlyUnreferenced)"
      >
        {{ i18n.filterUnreferenced }}
      </button>
      <button
        class="rm-chip"
        :class="{ 'is-active': onlyLarge }"
        @click="emit('update:onlyLarge', !onlyLarge)"
      >
        {{ i18n.filterLarge }}
      </button>
      <button
        class="rm-chip"
        @click="emit('clearFilters')"
      >
        {{ i18n.clearFilters }}
      </button>
      <span class="rm-toolbar__count">{{ total }} / {{ allTotal }}</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import type {
  AssetKind,
  AssetSortBy,
  ResourceManagerI18n,
  SortDirection,
} from "../types"
import IconWrapper from "@/components/IconWrapper.vue"
import { ASSET_KINDS } from "../utils/assetList"

interface Props {
  i18n: ResourceManagerI18n
  query: string
  kind: AssetKind | "all"
  sortBy: AssetSortBy
  sortDir: SortDirection
  onlyUnreferenced: boolean
  onlyLarge: boolean
  /** 当前筛选结果数 */
  total: number
  /** 全部资源数 */
  allTotal: number
}

interface Emits {
  (e: "update:query", value: string): void
  (e: "update:kind", value: AssetKind | "all"): void
  (e: "update:sortBy", value: AssetSortBy): void
  (e: "update:sortDir", value: SortDirection): void
  (e: "update:onlyUnreferenced", value: boolean): void
  (e: "update:onlyLarge", value: boolean): void
  (e: "clearFilters"): void
}

const props = defineProps<Props>()
const emit = defineEmits<Emits>()

/** 大类文案映射（与 ResourceManagerI18n 键一一对应） */
const KIND_LABEL_KEY: Record<AssetKind, keyof ResourceManagerI18n> = {
  image: "kindImage",
  document: "kindDocument",
  audio: "kindAudio",
  video: "kindVideo",
  archive: "kindArchive",
  other: "kindOther",
}

function kindLabel(kind: AssetKind): string {
  return props.i18n[KIND_LABEL_KEY[kind]]
}
</script>

<style scoped lang="scss">
@use "../styles/AssetToolbar.scss";
</style>
