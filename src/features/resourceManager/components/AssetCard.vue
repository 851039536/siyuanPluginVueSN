<!-- 资源卡片：方形媒体区 + 名称/元信息 + hover 操作浮层（复制/打开/定位/移动/重命名/引用/删除） -->
<template>
  <li
    class="rm-card"
    :class="{ 'rm-card--selected': selected }"
  >
    <!-- 多选：与压缩/删除/导出共用同一份选择态 -->
    <label
      class="rm-card__check"
      :title="i18n.selectedCountLabel"
      @click.stop
    >
      <input
        type="checkbox"
        :checked="selected"
        @change="onToggleSelect(item.path)"
      />
    </label>

    <!-- 媒体区：图片出缩略图，其余按大类出图标 + 扩展名 -->
    <div class="rm-card__media">
      <img
        v-if="showThumb"
        :src="thumbSrc"
        alt=""
        loading="lazy"
        @error="thumbFailed = true"
        @click="onPreview(item)"
      >
      <div
        v-else
        class="rm-card__fallback"
        @click="onPreview(item)"
      >
        <IconWrapper
          :name="kindIcon"
          :size="20"
        />
        <span v-if="item.ext">{{ item.ext.toUpperCase() }}</span>
      </div>

      <!-- 未引用标记：一眼看出可清理项 -->
      <span
        v-if="item.unreferenced"
        class="rm-card__badge"
        :title="i18n.filterUnreferenced"
      >0</span>

      <!-- hover 操作浮层：4 列图标，不占卡片高度 -->
      <div class="rm-card__overlay">
        <button
          v-for="action in actions"
          :key="action.key"
          class="rm-card__action"
          :class="{ 'is-danger': action.danger }"
          :title="action.title"
          @click.stop="action.run()"
        >
          <IconWrapper
            :name="action.icon"
            :size="13"
          />
        </button>
      </div>
    </div>

    <div class="rm-card__footer">
      <div
        class="rm-card__name"
        :title="item.path"
      >
        {{ item.name }}
      </div>
      <div class="rm-card__meta">
        <span v-if="item.size > 0">{{ sizeText }}</span>
        <span
          v-if="item.refCount > 0"
          :title="i18n.refCountLabel"
        >{{ item.refCount }}</span>
      </div>
    </div>
  </li>
</template>

<script setup lang="ts">
import type {
  AssetItem,
  ResourceManagerI18n,
} from "../types"
import type { IconKey } from "@/components/kit/icons"
import {
  computed,
  ref,
  watch,
} from "vue"
import IconWrapper from "@/components/IconWrapper.vue"
import { formatBytes } from "@/utils/format"

interface Props {
  i18n: ResourceManagerI18n
  item: AssetItem
  selected: boolean
  /** 构造 /assets 图片 src（父层注入，保持编码规则唯一） */
  buildSrc: (path: string) => string
  /** 缩略图缓存破坏版本（覆盖写回后自增） */
  srcVersion: number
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

interface CardAction {
  key: string
  icon: IconKey
  title: string
  danger?: boolean
  run: () => void
}

const props = defineProps<Props>()

/** 缩略图加载失败：回退到「图标 + 扩展名」占位 */
const thumbFailed = ref(false)

const showThumb = computed(() => props.item.kind === "image" && !thumbFailed.value)
const thumbSrc = computed(() =>
  props.buildSrc(props.item.path) + (props.srcVersion ? `?v=${props.srcVersion}` : ""),
)
const sizeText = computed(() => formatBytes(props.item.size, 1))

const KIND_ICON: Record<AssetItem["kind"], IconKey> = {
  image: "imageOutline",
  document: "fileOutline",
  audio: "headphones",
  video: "videoOutline",
  archive: "archiveOutline",
  other: "fileOutline",
}
const kindIcon = computed(() => KIND_ICON[props.item.kind])

/** 卡片操作条：顺序即浮层内 4×2 网格顺序 */
const actions = computed<CardAction[]>(() => [
  {
    key: "copy",
    icon: "copy",
    title: props.i18n.copyPath,
    run: () => props.onCopyPath(props.item.path),
  },
  {
    key: "md",
    icon: "linkVariant",
    title: props.i18n.copyMdRef,
    run: () => props.onCopyMdRef(props.item.path, props.item.kind === "image"),
  },
  {
    key: "folder",
    icon: "folderOpen",
    title: props.i18n.openInFolder,
    run: () => props.onOpenFolder(props.item.path),
  },
  {
    key: "locate",
    icon: "magnify",
    title: props.i18n.locate,
    run: () => props.onLocate(props.item.path),
  },
  {
    key: "move",
    icon: "folderMove",
    title: props.i18n.moveAsset,
    run: () => props.onMove(props.item.path),
  },
  {
    key: "rename",
    icon: "pencilOutline",
    title: props.i18n.rename,
    run: () => props.onRename(props.item),
  },
  {
    key: "references",
    icon: "linkVariant",
    title: props.i18n.references,
    run: () => props.onReferences(props.item),
  },
  {
    key: "delete",
    icon: "delete",
    title: props.i18n.deleteAsset,
    danger: true,
    run: () => props.onDelete(props.item),
  },
])

// 路径或版本变化时重置失败标记：覆盖写回/重命名后应重新尝试加载缩略图
watch(
  () => [props.item.path, props.srcVersion],
  () => {
    thumbFailed.value = false
  },
)
</script>

<style scoped lang="scss">
@use "../styles/AssetCard.scss";
</style>
