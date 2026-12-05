<!-- 资源预览浮层：按大类渲染图片/视频/音频/PDF，其余类型提示不可预览 -->
<template>
  <Teleport to="body">
    <Transition name="rm-preview-fade">
      <div
        v-if="item"
        class="rm-preview"
        @click.self="onClose"
      >
        <div class="rm-preview__panel">
          <div class="rm-preview__header">
            <span
              class="rm-preview__name"
              :title="item.path"
            >{{ item.path }}</span>
            <button
              class="rm-preview__close"
              :title="i18n.cancel"
              @click="onClose"
            >
              <IconWrapper
                name="close"
                :size="14"
              />
            </button>
          </div>

          <div class="rm-preview__body">
            <img
              v-if="item.kind === 'image'"
              :src="buildSrc(item.path)"
              alt=""
            >
            <video
              v-else-if="item.kind === 'video'"
              :src="buildSrc(item.path)"
              controls
              autoplay
            />
            <audio
              v-else-if="item.kind === 'audio'"
              :src="buildSrc(item.path)"
              controls
              autoplay
            />
            <iframe
              v-else-if="isPdf"
              :src="buildSrc(item.path)"
              :title="item.name"
            />
            <div
              v-else
              class="rm-preview__fallback"
            >
              <IconWrapper
                :name="kindIcon"
                :size="28"
              />
              <span>{{ i18n.previewUnsupported }}</span>
            </div>
          </div>

          <div class="rm-preview__footer">
            <span class="rm-preview__meta">
              {{ sizeText }}
              <template v-if="item.refCount > 0"> · {{ i18n.refCountLabel }}: {{ item.refCount }}</template>
            </span>
            <button
              class="rm-preview__btn"
              @click="onOpenFolder(item.path)"
            >
              {{ i18n.previewOpenFolder }}
            </button>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import type {
  AssetItem,
  ResourceManagerI18n,
} from "../types"
import type { IconKey } from "@/components/kit/icons"
import { computed } from "vue"
import IconWrapper from "@/components/IconWrapper.vue"
import { formatBytes } from "@/utils/format"

interface Props {
  i18n: ResourceManagerI18n
  /** 当前预览条目（null = 关闭） */
  item: AssetItem | null
  buildSrc: (path: string) => string
  onClose: () => void
  onOpenFolder: (path: string) => void
}

const props = defineProps<Props>()

const KIND_ICON: Record<AssetItem["kind"], IconKey> = {
  image: "imageOutline",
  document: "fileOutline",
  audio: "headphones",
  video: "videoOutline",
  archive: "archiveOutline",
  other: "fileOutline",
}

const kindIcon = computed(() => (props.item ? KIND_ICON[props.item.kind] : "fileOutline"))
const sizeText = computed(() => (props.item ? formatBytes(props.item.size, 1) : ""))
const isPdf = computed(() => props.item?.ext === "pdf")
</script>

<style scoped lang="scss">
@use "../styles/AssetPreview.scss";
</style>
