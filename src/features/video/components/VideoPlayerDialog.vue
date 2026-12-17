<template>
  <Teleport to="body">
  <Dialog
    :visible="visible"
    size="large"
    :header="title || t('videoPlayerTitle')"
    :dismissable-mask="true"
    @update:visible="handleDialogVisible"
  >
    <div class="video-player-container">
      <VideoPlayer
        v-if="visible && videoUrl"
        :src="videoUrl"
        :width="playerWidth"
        :height="playerHeight"
        :fluid="fluid"
        @ready="(player) => emit('ready', player)"
        @error="(error) => emit('error', error)"
      />
      <div
        v-if="video"
        class="video-details"
      >
        <h4>{{ video.name }}</h4>
        <div class="video-meta">
          <span class="video-category">{{ categoryLabel }}</span>
          <span>{{ formatFileSize(video.size) }}</span>
          <span>{{ formatDate(video.modTime) }}</span>
        </div>
      </div>
    </div>
  </Dialog>
  </Teleport>
</template>

<script setup lang="ts">
import type Player from "video.js/dist/types/player"
import Dialog from "@/components/Dialog.vue"
import { usePlugin } from "@/main"
import type { VideoData } from "../types"
import { formatFileSize } from "../utils/utils"
import { ROOT_CATEGORY } from "../utils/videoPaths"
import { videoT } from "../utils/videoI18n"
import VideoPlayer from "./VideoPlayer.vue"
import { computed } from "vue"

const props = withDefaults(defineProps<{
  visible?: boolean
  video?: VideoData | null
  videoUrl?: string
  title?: string
  playerWidth?: number
  playerHeight?: number
  fluid?: boolean
}>(), {
  visible: false,
  title: "",
  playerWidth: 800,
  playerHeight: 450,
  fluid: false,
})

const emit = defineEmits<{
  close: []
  ready: [player: Player]
  error: [error: unknown]
}>()

const plugin = usePlugin()
function t(key: string, vars?: Record<string, string | number>): string {
  return videoT(plugin, key, vars)
}

const categoryLabel = computed(() => {
  const category = props.video?.category
  if (!category || category === ROOT_CATEGORY) return t("rootCategory")
  return category
})

function handleDialogVisible(visible: boolean) {
  if (visible) return
  emit("close")
}

function formatDate(timestamp?: number): string {
  if (!timestamp) return ""
  return new Date(timestamp).toLocaleDateString()
}
</script>

<style scoped lang="scss">
@use "../styles/VideoPlayerDialog.scss";
@use "../styles/index.scss";
</style>
