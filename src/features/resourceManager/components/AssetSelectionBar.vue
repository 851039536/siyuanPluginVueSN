<!-- 多选操作条：全选可见 / 已选统计 / 批量压缩、导出、删除 -->
<template>
  <div class="rm-selection">
    <button
      class="rm-selection__toggle"
      :title="allVisibleSelected ? i18n.clearSelection : i18n.selectAllVisible"
      @click="allVisibleSelected ? emit('clear') : emit('selectAll')"
    >
      <IconWrapper
        :name="allVisibleSelected ? 'checkboxMultipleOutline' : 'check'"
        :size="12"
      />
      {{ allVisibleSelected ? i18n.clearSelection : i18n.selectAllVisible }}
    </button>

    <span class="rm-selection__count">
      {{ i18n.selectedCountLabel }}: {{ count }}
      <template v-if="count > 0 && bytes > 0"> · {{ sizeText }}</template>
    </span>

    <div class="rm-selection__actions">
      <button
        v-if="imageCount > 0"
        class="rm-selection__btn"
        :disabled="compressing"
        @click="emit('compress')"
      >
        {{ i18n.compress }} ({{ imageCount }})
      </button>
      <button
        class="rm-selection__btn"
        :disabled="count === 0 || exporting"
        @click="emit('export')"
      >
        {{ exporting ? i18n.exporting : i18n.exportSelected }}
      </button>
      <button
        class="rm-selection__btn rm-selection__btn--danger"
        :disabled="count === 0 || deleting"
        @click="emit('delete')"
      >
        {{ i18n.deleteAsset }}
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { ResourceManagerI18n } from "../types"
import { computed } from "vue"
import IconWrapper from "@/components/IconWrapper.vue"
import { formatBytes } from "@/utils/format"

interface Props {
  i18n: ResourceManagerI18n
  /** 已选条目数 */
  count: number
  /** 已选条目总体积 */
  bytes: number
  /** 已选条目中的图片数（压缩只对图片生效） */
  imageCount: number
  /** 当前可见列表是否已全选 */
  allVisibleSelected: boolean
  exporting: boolean
  compressing: boolean
  deleting: boolean
}

interface Emits {
  (e: "selectAll"): void
  (e: "clear"): void
  (e: "compress"): void
  (e: "export"): void
  (e: "delete"): void
}

const props = defineProps<Props>()
const emit = defineEmits<Emits>()

const sizeText = computed(() => formatBytes(props.bytes, 1))
</script>

<style scoped lang="scss">
@use "../styles/AssetSelectionBar.scss";
</style>
