<!-- 资源统计头：6 大类数量/体积，点击可快速切换大类筛选 -->
<template>
  <div class="rm-stats">
    <button
      v-for="entry in entries"
      :key="entry.kind"
      class="rm-stats__item"
      :class="{ 'is-active': activeKind === entry.kind }"
      :title="`${entry.label} · ${formatBytes(entry.bytes, 1)}`"
      @click="emit('selectKind', activeKind === entry.kind ? 'all' : entry.kind)"
    >
      <IconWrapper
        :name="entry.icon"
        :size="13"
      />
      <span class="rm-stats__count">{{ entry.count }}</span>
      <span class="rm-stats__size">{{ formatBytes(entry.bytes, 1) }}</span>
    </button>
  </div>
</template>

<script setup lang="ts">
import type {
  AssetKind,
  AssetStatsEntry,
  ResourceManagerI18n,
} from "../types"
import type { AssetStats } from "../utils/assetList"
import type { IconKey } from "@/components/kit/icons"
import { computed } from "vue"
import IconWrapper from "@/components/IconWrapper.vue"
import { formatBytes } from "@/utils/format"
import { ASSET_KINDS } from "../utils/assetList"

interface Props {
  i18n: ResourceManagerI18n
  stats: AssetStats
  activeKind: AssetKind | "all"
}

interface Emits {
  (e: "selectKind", kind: AssetKind | "all"): void
}

const props = defineProps<Props>()
const emit = defineEmits<Emits>()

/** 大类 → 图标（与卡片占位图标保持一致） */
const KIND_ICON: Record<AssetKind, IconKey> = {
  image: "imageOutline",
  document: "fileOutline",
  audio: "headphones",
  video: "videoOutline",
  archive: "archiveOutline",
  other: "fileOutline",
}

const KIND_LABEL_KEY: Record<AssetKind, keyof ResourceManagerI18n> = {
  image: "kindImage",
  document: "kindDocument",
  audio: "kindAudio",
  video: "kindVideo",
  archive: "kindArchive",
  other: "kindOther",
}

interface StatEntry extends AssetStatsEntry {
  kind: AssetKind
  label: string
  icon: IconKey
}

const entries = computed<StatEntry[]>(() => ASSET_KINDS.map((kind) => ({
  kind,
  label: props.i18n[KIND_LABEL_KEY[kind]],
  icon: KIND_ICON[kind],
  ...props.stats[kind],
})))
</script>

<style scoped lang="scss">
@use "../styles/AssetStatsHeader.scss";
</style>
