<template>
  <div
    class="video-item"
    :class="{ 'is-encrypted': isEncrypted }"
    @click="handleClick"
  >
    <div class="video-thumbnail">
      <div class="video-icon">
        <IconWrapper
          name="video"
          :size="18"
        />
      </div>
      <div class="video-info">
        <span
          class="video-name"
          :title="video.name"
        >{{ video.name }}</span>
        <span class="video-size">{{ formatFileSize(video.size) }}</span>
      </div>
    </div>
    <div class="video-actions">
      <span class="video-category">{{ categoryLabel }}</span>
      <div class="action-buttons">
        <Button
          variant="ghost"
          size="xsmall"
          icon="play"
          :title="playTitle"
          @click.stop="handlePlay"
        />
        <template v-if="isEncrypted">
          <Button
            variant="ghost"
            size="xsmall"
            icon="encryption"
            :title="decryptTitle"
            @click.stop="handleDecrypt"
          />
          <span
            class="encrypted-badge"
            :title="encryptionType"
          >{{ encryptionType }}</span>
        </template>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { VideoData } from "../types"
import { computed } from "vue"
import Button from "@/components/Button.vue"
import IconWrapper from "@/components/IconWrapper.vue"
import { usePlugin } from "@/main"
import { formatFileSize } from "../utils/utils"
import { isLegacyCompressedVideo, isNewEncryptedVideo } from "../utils/crypto"
import { ROOT_CATEGORY } from "../utils/videoPaths"
import { videoT } from "../utils/videoI18n"

/**
 * 组件 Props
 */
export interface VideoListItemProps {
  /** 视频数据 */
  video: VideoData
  /** 是否显示解密按钮 */
  showDecrypt?: boolean
}

/**
 * 组件事件
 */
export interface VideoListItemEmits {
  /** 点击视频项（播放） */
  (e: "play", video: VideoData): void
  /** 点击解密按钮 */
  (e: "decrypt", video: VideoData): void
}

const props = withDefaults(defineProps<VideoListItemProps>(), {
  showDecrypt: true,
})

const emit = defineEmits<VideoListItemEmits>()

const plugin = usePlugin()
function t(key: string, vars?: Record<string, string | number>): string {
  return videoT(plugin, key, vars)
}

// 判断是否是加密视频
const isEncrypted = computed(() => {
  return isNewEncryptedVideo(props.video.name) || isLegacyCompressedVideo(props.video.name)
})

// 加密类型
const encryptionType = computed(() => {
  if (isNewEncryptedVideo(props.video.name)) return t("encryptedBadge")
  if (isLegacyCompressedVideo(props.video.name)) return t("legacyBadge")
  return ""
})

// 播放按钮提示
const playTitle = computed(() => {
  return isEncrypted.value ? t("playEncrypted") : t("play")
})

const decryptTitle = computed(() => {
  return isLegacyCompressedVideo(props.video.name) ? t("unpackLegacy") : t("decrypt")
})

const categoryLabel = computed(() => {
  return props.video.category === ROOT_CATEGORY ? t("rootCategory") : props.video.category
})

// 处理点击
function handleClick() {
  emit("play", props.video)
}

// 处理播放按钮
function handlePlay() {
  emit("play", props.video)
}

// 处理解密
function handleDecrypt() {
  emit("decrypt", props.video)
}
</script>

<style lang="scss" scoped>
@use "../styles/VideoListItem.scss";
</style>
