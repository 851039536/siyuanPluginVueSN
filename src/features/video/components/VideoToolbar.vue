<template>
  <div class="video-toolbar">
    <!-- 主要操作按钮 -->
    <Button
      variant="primary"
      size="xsmall"
      @click="handleRefresh"
    >
      <template #icon>
        <IconWrapper
          name="refresh"
          :size="14"
        />
      </template>
      <span>{{ t("refreshList") }}</span>
    </Button>
    <Button
      variant="secondary"
      size="xsmall"
      @click="handleOpenFolder"
    >
      <template #icon>
        <IconWrapper
          name="folder"
          :size="14"
        />
      </template>
      <span>{{ t("openFolder") }}</span>
    </Button>

    <!-- 加密相关按钮 -->
    <Button
      v-if="showEncryptBtn"
      variant="ghost"
      size="xsmall"
      class="btn-encrypt"
      @click="handleBatchEncrypt"
    >
      <template #icon>
        <IconWrapper
          name="encryption"
          :size="14"
        />
      </template>
      <span>{{ t("batchEncrypt") }}</span>
    </Button>
    <Button
      v-if="showDecryptBtn"
      variant="ghost"
      size="xsmall"
      class="btn-decrypt"
      @click="handleBatchDecrypt"
    >
      <template #icon>
        <IconWrapper
          name="encryption"
          :size="14"
        />
      </template>
      <span>{{ t("batchDecrypt") }}</span>
    </Button>

    <!-- FFmpeg 工具组 -->
    <div class="ffmpeg-tools">
      <Button
        variant="ghost"
        size="xsmall"
        class="btn-ffmpeg"
        :title="t('downloadVideoTitle')"
        @click="handleDownloadVideo"
      >
        <template #icon>
          <IconWrapper
            name="download"
            :size="14"
          />
        </template>
        <span>{{ t("downloadVideoTitle") }}</span>
      </Button>
      <Button
        variant="ghost"
        size="xsmall"
        class="btn-ffmpeg"
        :title="t('mergeVideos')"
        @click="handleMergeVideos"
      >
        <template #icon>
          <IconWrapper
            name="merge"
            :size="14"
          />
        </template>
        <span>{{ t("mergeVideos") }}</span>
      </Button>
      <Button
        variant="ghost"
        size="xsmall"
        class="btn-ffmpeg"
        :title="t('mergeVideoAudio')"
        @click="handleMergeAudio"
      >
        <template #icon>
          <IconWrapper
            name="merge"
            :size="14"
          />
        </template>
        <span>{{ t("mergeVideoAudio") }}</span>
      </Button>
      <Button
        variant="ghost"
        size="xsmall"
        class="btn-ffmpeg"
        :title="t('compressVideo')"
        @click="handleCompress"
      >
        <template #icon>
          <IconWrapper
            name="video"
            :size="14"
          />
        </template>
        <span>{{ t("compressVideo") }}</span>
      </Button>
    </div>

    <!-- 分类筛选 -->
    <div
      v-if="categories.length > 0"
      class="category-filter"
    >
      <label>{{ t("categoryLabel") }}:</label>
      <Select
        :model-value="selectedCategory"
        :options="categoryOptions"
        size="xsmall"
        @update:model-value="handleCategoryChange"
      />
    </div>

    <!-- FFmpeg 设置按钮 -->
    <Button
      variant="ghost"
      size="xsmall"
      @click="handleFFmpegSettings"
    >
      <template #icon>
        <IconWrapper
          name="settings"
          :size="14"
        />
      </template>
      <span>{{ t("ffmpegSettings") }}</span>
    </Button>

    <div class="toolbar-spacer"></div>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue"
import Button from "@/components/Button.vue"
import IconWrapper from "@/components/IconWrapper.vue"
import Select from "@/components/Select.vue"
import { usePlugin } from "@/main"
import { ROOT_CATEGORY } from "../utils/videoPaths"
import { videoT } from "../utils/videoI18n"

/**
 * 组件 Props
 */
export interface VideoToolbarProps {
  /** 分类列表 */
  categories?: string[]
  /** 当前选中的分类 */
  selectedCategory?: string
  /** 是否显示加密按钮 */
  showEncryptBtn?: boolean
  /** 是否显示解密按钮 */
  showDecryptBtn?: boolean
  /** 是否显示 FFmpeg 工具 */
  showFFmpegTools?: boolean
  /** FFmpeg 是否可用 */
  hasFFmpeg?: boolean
  /** FFmpeg 路径 */
  ffmpegPath?: string
}

/**
 * 组件事件
 */
export interface VideoToolbarEmits {
  /** 刷新列表 */
  (e: "refresh"): void
  /** 打开文件夹 */
  (e: "openFolder"): void
  /** 批量加密 */
  (e: "batchEncrypt"): void
  /** 批量解密 */
  (e: "batchDecrypt"): void
  /** 下载视频 */
  (e: "downloadVideo"): void
  /** 视频合并 */
  (e: "mergeVideos"): void
  /** 视频音频合并 */
  (e: "mergeAudio"): void
  /** 视频压缩 */
  (e: "compress"): void
  /** FFmpeg 设置 */
  (e: "ffmpegSettings"): void
  /** 分类变化 */
  (e: "categoryChange", category: string): void
}

const props = withDefaults(defineProps<VideoToolbarProps>(), {
  categories: () => [],
  selectedCategory: "",
  showEncryptBtn: false,
  showDecryptBtn: false,
  showFFmpegTools: false,
  hasFFmpeg: false,
  ffmpegPath: "",
})

const emit = defineEmits<VideoToolbarEmits>()

const plugin = usePlugin()
function t(key: string, vars?: Record<string, string | number>): string {
  return videoT(plugin, key, vars)
}

// 分类选项
const categoryOptions = computed(() => [
  {
    value: "",
    label: t("allCategories"),
  },
  ...props.categories.map((cat) => ({
    value: cat,
    label: cat === ROOT_CATEGORY ? t("rootCategory") : cat,
  })),
])

// 事件处理方法
function handleRefresh() {
  emit("refresh")
}

function handleOpenFolder() {
  emit("openFolder")
}

function handleBatchEncrypt() {
  emit("batchEncrypt")
}

function handleBatchDecrypt() {
  emit("batchDecrypt")
}

function handleDownloadVideo() {
  emit("downloadVideo")
}

function handleMergeVideos() {
  emit("mergeVideos")
}

function handleMergeAudio() {
  emit("mergeAudio")
}

function handleCompress() {
  emit("compress")
}

function handleFFmpegSettings() {
  emit("ffmpegSettings")
}

function handleCategoryChange(value: string) {
  emit("categoryChange", value)
}
</script>

<style lang="scss" scoped>
@use "../styles/VideoToolbar.scss";
</style>
