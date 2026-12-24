<template>
  <Teleport to="body">
    <Dialog
      :visible="visible"
      class="video-manager"
      size="large"
      :close-label="t('close')"
      dismissable-mask
      @update:visible="handleDialogVisible"
    >
      <!-- 标题行：标题 + 视频数量上下文，关闭由共享动作区渲染 -->
      <template #header="{ headerId }">
        <DialogHeading
          :title="t('title')"
          :title-id="headerId"
          :context="videoCountText"
        />
      </template>

      <VideoToolbar
        :categories="categories"
        :selected-category="selectedCategory"
        :show-encrypt-btn="hasUnencryptedVideos"
        :show-decrypt-btn="hasEncryptedVideos"
        :show-ffmpeg-tools="true"
        :has-ffmpeg="hasFFmpeg"
        :ffmpeg-path="currentFFmpegPath"
        @refresh="refreshList"
        @open-folder="openVideoFolder"
        @batch-encrypt="showBatchEncryptDialog"
        @batch-decrypt="showBatchDecryptDialog"
        @download-video="showDownloadDialog"
        @merge-videos="showMergeDialog"
        @merge-audio="showMergeAudioDialog"
        @compress="showCompressDialog"
        @ffmpeg-settings="showFFmpegPathDialog"
        @category-change="handleCategoryChange"
      />

      <div class="video-content">
        <div
          v-if="loading && videos.length === 0"
          class="empty-state"
        >
          <p>{{ t("loadingVideos") }}</p>
        </div>
        <div
          v-else-if="libraryError"
          class="empty-state"
        >
          <p class="video-error-text">
            {{ t("listLoadFailed", { msg: libraryError }) }}
          </p>
          <Button
            variant="secondary"
            size="xsmall"
            @click="refreshList"
          >
            {{ t("retry") }}
          </Button>
        </div>
        <div
          v-else-if="filteredVideos.length > 0"
          class="video-list"
        >
          <div class="video-grid">
            <VideoListItem
              v-for="video in filteredVideos"
              :key="video.path"
              :video="video"
              @play="playVideo"
              @decrypt="handleSingleDecrypt"
            />
          </div>
        </div>
        <div
          v-else
          class="empty-state"
        >
          <IconWrapper
            name="video"
            :size="64"
            class="empty-icon"
          />
          <p>{{ t("noVideos") }}</p>
          <p class="empty-hint">
            {{ t("emptyHint") }}
          </p>
        </div>
      </div>
    </Dialog>
  </Teleport>

  <VideoPlayerDialog
    :visible="playerVisible"
    :video="currentVideo"
    :video-url="currentVideoUrl"
    :title="t('title')"
    @close="closePlayer"
    @error="handlePlayerError"
  />

  <VideoDownloadDialog
    :visible="downloadDialogVisible"
    @close="closeDownloadDialog"
    @success="refreshList"
  />

  <EncryptDialog
    :visible="encryptDialogVisible"
    :unencrypted-count="unencryptedCount"
    :password="encryptPassword"
    :progress="encryptProgress"
    :progress-percent="encryptProgressPercent"
    :current-file="encryptCurrentFile"
    :current-index="encryptCurrentIndex"
    :total-count="encryptTotalCount"
    :result="encryptResult"
    @update:password="encryptPassword = $event"
    @close="closeEncryptDialog"
    @start="handleBatchEncrypt"
  />

  <DecryptDialog
    :visible="decryptDialogVisible"
    :encrypted-count="encryptedCount"
    :password="decryptPassword"
    :progress="decryptProgress"
    :progress-percent="decryptProgressPercent"
    :current-file="decryptCurrentFile"
    :current-index="decryptCurrentIndex"
    :total-count="decryptTotalCount"
    :result="decryptResult"
    @update:password="decryptPassword = $event"
    @close="closeDecryptDialog"
    @start="handleBatchDecrypt"
  />

  <MergeDialog
    :visible="mergeDialogVisible"
    :selected-videos="mergeSelectedVideos"
    :videos="videos"
    :output-name="mergeOutputName"
    :progress="mergeProgress"
    :progress-percent="mergeProgressPercent"
    :result="mergeResult"
    :is-selected="isVideoSelected"
    @close="closeMergeDialog"
    @remove="removeMergeVideo"
    @toggle="toggleMergeVideo"
    @start="handleMergeVideos"
    @update:output-name="mergeOutputName = String($event ?? '')"
  />

  <MergeAudioDialog
    :visible="mergeAudioDialogVisible"
    :video-options="videoOptions"
    :audio-options="audioOptions"
    :selected-video="selectedVideoForMerge"
    :selected-audio="selectedAudioForMerge"
    :output-name="mergeAudioOutputName"
    :progress="mergeAudioProgress"
    :progress-percent="mergeAudioProgressPercent"
    :result="mergeAudioResult"
    @close="closeMergeAudioDialog"
    @start="handleMergeVideoAudio"
    @update:selected-video="selectedVideoForMerge = String($event ?? '')"
    @update:selected-audio="selectedAudioForMerge = String($event ?? '')"
    @update:output-name="mergeAudioOutputName = String($event ?? '')"
  />

  <CompressDialog
    :visible="compressDialogVisible"
    :video-options="videoOptions"
    :selected-video="selectedVideoForCompress"
    :mode="compressMode"
    :crf="compressCRF"
    :bitrate="compressBitrate"
    :output-name="compressOutputName"
    :original-size="formatFileSize(getVideoSize(selectedVideoForCompress))"
    :progress="compressProgress"
    :progress-percent="compressProgressPercent"
    :result="compressResult"
    :original-size-result="formatFileSize(compressOriginalSize)"
    :new-size="formatFileSize(compressNewSize)"
    :compression-rate="calculateCompressionRate(compressOriginalSize, compressNewSize)"
    @close="closeCompressDialog"
    @start="handleCompressVideo"
    @update:selected-video="selectedVideoForCompress = $event"
    @update:mode="compressMode = $event === 'bitrate' ? 'bitrate' : 'crf'"
    @update:crf="compressCRF = Number($event)"
    @update:bitrate="compressBitrate = String($event ?? '')"
    @update:output-name="compressOutputName = String($event ?? '')"
  />

  <FFmpegPathDialog
    :visible="ffmpegPathDialogVisible"
    :current-path="currentFFmpegPath"
    :custom-path="customFFmpegPath"
    :test-result="ffmpegTestResult"
    @close="closeFFmpegPathDialog"
    @reset="resetFFmpegPath"
    @test="testFFmpegPath"
    @save="saveFFmpegPath"
    @update:custom-path="customFFmpegPath = String($event ?? '')"
  />

  <VideoPasswordDialog
    :visible="passwordDialogVisible"
    :title="passwordDialogTitle"
    :message="passwordDialogMessage"
    :confirm-label="passwordDialogConfirmLabel"
    :password="passwordInput"
    :progress="passwordProgress"
    @update:password="passwordInput = $event"
    @close="closePasswordDialog"
    @confirm="handlePasswordConfirm"
  />
</template>

<script setup lang="ts">
import { showMessage } from "siyuan"
import { computed, onBeforeUnmount, ref, shallowRef, watch } from "vue"
import { getWorkspaceDir } from "@/api"
import Button from "@/components/Button.vue"
import Dialog from "@/components/Dialog.vue"
import DialogHeading from "@/components/DialogHeading.vue"
import IconWrapper from "@/components/IconWrapper.vue"
import { openPathInShell } from "@/utils/electronDialog"
import { getErrorMessage } from "@/utils/stringUtils"
import { usePlugin } from "@/main"
import VideoDownloadDialog from "./components/VideoDownloadDialog.vue"
import VideoListItem from "./components/VideoListItem.vue"
import VideoPlayerDialog from "./components/VideoPlayerDialog.vue"
import VideoToolbar from "./components/VideoToolbar.vue"
import VideoPasswordDialog from "./components/VideoPasswordDialog.vue"
import EncryptDialog from "./components/EncryptDialog.vue"
import DecryptDialog from "./components/DecryptDialog.vue"
import MergeDialog from "./components/MergeDialog.vue"
import MergeAudioDialog from "./components/MergeAudioDialog.vue"
import CompressDialog from "./components/CompressDialog.vue"
import FFmpegPathDialog from "./components/FFmpegPathDialog.vue"
import type { VideoData } from "./types"
import {
  isEncryptedVideo,
  isLegacyCompressedVideo,
  isNewEncryptedVideo,
} from "./utils/crypto"
import {
  buildVideoPath,
  calculateCompressionRate,
  clearFFmpegPath,
  compressVideo,
  formatFileSize,
  getCurrentFFmpegPath,
  isFFmpegAvailable,
  mergeVideoAudio,
  mergeVideos,
  setFFmpegPath,
  testFFmpegExecutable,
} from "./utils/ffmpeg"
import {
  decryptAllVideos,
  decryptVideoFile,
  encryptAllVideos,
  getAudioList,
  getVideoLibrary,
  getVideoUrl,
  type AudioItem,
  type BatchOperationResult,
} from "./utils/videoApi"
import { isPlainVideoFileName } from "./utils/videoPaths"
import { videoT } from "./utils/videoI18n"
import { reportVideoAction } from "./utils/videoOperationLog"

const props = defineProps<{
  visible: boolean
}>()

const emit = defineEmits<{
  close: []
}>()

const plugin = usePlugin()
function t(key: string, vars?: Record<string, string | number>): string {
  return videoT(plugin, key, vars)
}

// ==================== 列表状态 ====================
const videos = shallowRef<VideoData[]>([])
const categories = ref<string[]>([])
const selectedCategory = ref("")
const libraryError = ref("")
const loading = ref(false)
let loadSequence = 0

// ==================== 播放状态 ====================
const playerVisible = ref(false)
const currentVideo = ref<VideoData | null>(null)
const currentVideoUrl = ref("")
let playbackToken = 0

// ==================== 单个视频密码对话框 ====================
const passwordDialogVisible = ref(false)
const passwordDialogMode = ref<"play" | "decrypt">("play")
const passwordTarget = ref<VideoData | null>(null)
const passwordInput = ref("")
const passwordProgress = ref(false)

// ==================== 批量加密/解密状态 ====================
const encryptDialogVisible = ref(false)
const encryptPassword = ref("")
const encryptProgress = ref(false)
const encryptCurrentIndex = ref(0)
const encryptTotalCount = ref(0)
const encryptCurrentFile = ref("")
const encryptResult = ref<BatchOperationResult | null>(null)

const decryptDialogVisible = ref(false)
const decryptPassword = ref("")
const decryptProgress = ref(false)
const decryptCurrentIndex = ref(0)
const decryptTotalCount = ref(0)
const decryptCurrentFile = ref("")
const decryptResult = ref<BatchOperationResult | null>(null)

// ==================== FFmpeg 状态 ====================
const hasFFmpeg = ref(false)
const currentFFmpegPath = ref("")
const ffmpegPathDialogVisible = ref(false)
const customFFmpegPath = ref("")
const ffmpegTestResult = ref<"success" | "failed" | null>(null)
let operationAbort: AbortController | null = null

const mergeDialogVisible = ref(false)
const mergeSelectedVideos = ref<VideoData[]>([])
const mergeOutputName = ref("merged_video.mp4")
const mergeProgress = ref(false)
const mergeProgressPercent = ref(0)
const mergeResult = ref<{ success: boolean; outputPath?: string; error?: string } | null>(null)

const mergeAudioDialogVisible = ref(false)
const selectedVideoForMerge = ref("")
const selectedAudioForMerge = ref("")
const audioFiles = ref<AudioItem[]>([])
const mergeAudioOutputName = ref("video_with_audio.mp4")
const mergeAudioProgress = ref(false)
const mergeAudioProgressPercent = ref(0)
const mergeAudioResult = ref<{ success: boolean; outputPath?: string; error?: string } | null>(null)

const compressDialogVisible = ref(false)
const selectedVideoForCompress = ref("")
const compressMode = ref<"crf" | "bitrate">("crf")
const compressCRF = ref(23)
const compressBitrate = ref("1000k")
const compressOutputName = ref("compressed_video.mp4")
const compressProgress = ref(false)
const compressProgressPercent = ref(0)
const compressResult = ref<{ success: boolean; outputPath?: string; error?: string } | null>(null)
const compressOriginalSize = ref(0)
const compressNewSize = ref(0)

const downloadDialogVisible = ref(false)

// ==================== 派生状态 ====================
const filteredVideos = computed(() => {
  if (!selectedCategory.value) return videos.value
  return videos.value.filter((video) => video.category === selectedCategory.value)
})

const unencryptedCount = computed(() =>
  videos.value.filter((video) => isPlainVideoFileName(video.name)).length,
)
const hasUnencryptedVideos = computed(() => unencryptedCount.value > 0)
const encryptedCount = computed(() =>
  videos.value.filter((video) => isEncryptedVideo(video.name)).length,
)
const hasEncryptedVideos = computed(() => encryptedCount.value > 0)

const encryptProgressPercent = computed(() =>
  encryptTotalCount.value === 0
    ? 0
    : Math.round((encryptCurrentIndex.value / encryptTotalCount.value) * 100),
)
const decryptProgressPercent = computed(() =>
  decryptTotalCount.value === 0
    ? 0
    : Math.round((decryptCurrentIndex.value / decryptTotalCount.value) * 100),
)

const videoOptions = computed(() => [
  { value: "", label: t("selectVideoOption") },
  ...videos.value.map((video) => ({
    value: video.path,
    label: `${video.name} (${formatFileSize(video.size)})`,
  })),
])

const audioOptions = computed(() => [
  { value: "", label: t("selectAudioOption") },
  ...audioFiles.value.map((audio) => ({
    value: audio.path,
    label: `${audio.name} (${formatFileSize(audio.size)})`,
  })),
])

const isBusy = computed(() =>
  encryptProgress.value
  || decryptProgress.value
  || mergeProgress.value
  || mergeAudioProgress.value
  || compressProgress.value
  || passwordProgress.value,
)

const passwordDialogTitle = computed(() =>
  passwordDialogMode.value === "play" ? t("playEncryptedTitle") : t("decryptEncryptedTitle"),
)
const passwordDialogMessage = computed(() =>
  passwordDialogMode.value === "play"
    ? t("playPasswordMessage", { name: passwordTarget.value?.name || "" })
    : t("decryptPasswordMessage", { name: passwordTarget.value?.name || "" }),
)
const passwordDialogConfirmLabel = computed(() =>
  passwordDialogMode.value === "play" ? t("decryptAndPlay") : t("decrypt"),
)

// ==================== 列表加载 ====================
async function loadLibrary(): Promise<void> {
  const sequence = ++loadSequence
  loading.value = true
  try {
    const library = await getVideoLibrary(plugin)
    if (sequence !== loadSequence) return
    libraryError.value = library.error || ""
    videos.value = library.videos
    categories.value = library.categories
    if (selectedCategory.value && !library.categories.includes(selectedCategory.value)) {
      selectedCategory.value = ""
    }
    const ids = new Set(library.videos.map((video) => video.path))
    mergeSelectedVideos.value = mergeSelectedVideos.value.filter((video) => ids.has(video.path))
    if (selectedVideoForMerge.value && !ids.has(selectedVideoForMerge.value)) {
      selectedVideoForMerge.value = ""
    }
    if (selectedVideoForCompress.value && !ids.has(selectedVideoForCompress.value)) {
      selectedVideoForCompress.value = ""
    }
  } catch (error) {
    if (sequence !== loadSequence) return
    libraryError.value = getErrorMessage(error)
  } finally {
    if (sequence === loadSequence) loading.value = false
  }
}

async function refreshList(): Promise<void> {
  await loadLibrary()
}

async function refreshFFmpegState(): Promise<void> {
  currentFFmpegPath.value = getCurrentFFmpegPath()
  hasFFmpeg.value = await isFFmpegAvailable()
}

watch(
  () => props.visible,
  (visible) => {
    if (!visible) return
    void loadLibrary()
    void refreshFFmpegState()
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  playbackToken++
  operationAbort?.abort()
  releasePlaybackUrl()
})

// ==================== 通用 ====================
function onClose() {
  emit("close")
}

function handleDialogVisible(visible: boolean) {
  if (!visible) onClose()
}

/** 标题栏上下文：有视频时展示「当前筛选数 / 总数 个视频」 */
const videoCountText = computed(() =>
  videos.value.length > 0
    ? t("xVideos", { count: filteredVideos.value.length, total: videos.value.length })
    : "",
)

function ensureIdle(): boolean {
  if (!isBusy.value) return true
  showMessage(t("operationBusy"), 2000, "info")
  return false
}

async function openVideoFolder() {
  const workspace = await getWorkspaceDir().catch(() => "")
  if (!workspace) {
    showMessage(t("cannotGetWorkspacePath"), 3000, "error")
    return
  }
  const opened = await openPathInShell(`${workspace.replace(/\\/g, "/")}/data/video`)
  if (!opened) showMessage(t("openFolderFailed"), 3000, "error")
}

function handleCategoryChange(category: string) {
  selectedCategory.value = category
}

/** 取路径最后一段作为日志目标（只留文件名，不记整段绝对路径） */
function baseName(path: string): string {
  return path.split(/[\\/]/).pop() || path
}

// ==================== 播放 ====================
function releasePlaybackUrl() {
  if (currentVideoUrl.value.startsWith("blob:")) {
    URL.revokeObjectURL(currentVideoUrl.value)
  }
  currentVideoUrl.value = ""
}

async function startPlayback(video: VideoData, password: string): Promise<boolean> {
  const token = ++playbackToken
  try {
    const url = await getVideoUrl(video.path, password)
    if (token !== playbackToken) {
      URL.revokeObjectURL(url)
      return false
    }
    releasePlaybackUrl()
    currentVideoUrl.value = url
    currentVideo.value = video
    playerVisible.value = true
    return true
  } catch (error) {
    if (token === playbackToken) {
      showMessage(t("videoPlayFailed", { msg: getErrorMessage(error) }), 5000, "error")
    }
    return false
  }
}

function playVideo(video: VideoData) {
  if (ensureIdle() === false) return
  if (isNewEncryptedVideo(video.name)) {
    passwordDialogMode.value = "play"
    passwordTarget.value = video
    passwordInput.value = ""
    passwordDialogVisible.value = true
    return
  }
  void startPlayback(video, "")
}

function closePlayer() {
  playbackToken++
  releasePlaybackUrl()
  playerVisible.value = false
  currentVideo.value = null
}

function handlePlayerError(error: unknown) {
  console.error("Video player error:", error)
  showMessage(t("videoPlayError"), 3000, "error")
}

// ==================== 单个密码对话框 ====================
function closePasswordDialog() {
  if (passwordProgress.value) return
  passwordDialogVisible.value = false
  passwordInput.value = ""
  passwordTarget.value = null
}

async function decryptOne(video: VideoData, password?: string): Promise<boolean> {
  const startedAt = Date.now()
  try {
    const operation = await decryptVideoFile(video.path, password)
    await loadLibrary()
    showMessage(
      operation.warning
        ? operation.warning
        : t("decryptSuccessMsg", { name: operation.fileName }),
      operation.warning ? 5000 : 3000,
      "info",
    )
    // 审计边界：单文件解密已写盘并刷新列表后记一条（只记源文件名与输出文件名）
    reportVideoAction(t, startedAt, { success: 1, failed: 0 }, {
      action: "video.decryptSingle",
      title: t("decrypt"),
      target: video.name,
      facts: [{ label: t("logFactOutput"), value: operation.fileName }],
    })
    return true
  } catch (error) {
    reportVideoAction(t, startedAt, { success: 0, failed: 1 }, {
      action: "video.decryptSingle",
      title: t("decrypt"),
      target: video.name,
      failureMessage: t("logDecryptFailed"),
    })
    showMessage(t("decryptFailed", { msg: getErrorMessage(error) }), 5000, "error")
    return false
  }
}

async function handleSingleDecrypt(video: VideoData) {
  if (ensureIdle() === false) return
  if (isNewEncryptedVideo(video.name)) {
    passwordDialogMode.value = "decrypt"
    passwordTarget.value = video
    passwordInput.value = ""
    passwordDialogVisible.value = true
    return
  }
  if (isLegacyCompressedVideo(video.name)) {
    passwordProgress.value = true
    try {
      await decryptOne(video)
    } finally {
      passwordProgress.value = false
    }
  }
}

async function handlePasswordConfirm() {
  if (passwordProgress.value || !passwordTarget.value || !passwordInput.value) return
  passwordProgress.value = true
  const video = passwordTarget.value
  let succeeded = false
  try {
    if (passwordDialogMode.value === "play") {
      succeeded = await startPlayback(video, passwordInput.value)
    } else {
      succeeded = await decryptOne(video, passwordInput.value)
    }
  } finally {
    passwordProgress.value = false
  }
  if (succeeded) closePasswordDialog()
}

// ==================== 批量加密/解密 ====================
function showBatchEncryptDialog() {
  if (!ensureIdle()) return
  if (unencryptedCount.value === 0) {
    showMessage(t("noVideosToEncrypt"), 2000, "info")
    return
  }
  encryptPassword.value = ""
  encryptResult.value = null
  encryptProgress.value = false
  encryptDialogVisible.value = true
}

function closeEncryptDialog() {
  if (encryptProgress.value) return
  encryptDialogVisible.value = false
  encryptPassword.value = ""
}

async function handleBatchEncrypt() {
  if (encryptProgress.value) return
  if (!encryptPassword.value) {
    showMessage(t("enterEncryptPassword"), 2000, "error")
    return
  }
  encryptProgress.value = true
  encryptResult.value = null
  encryptCurrentIndex.value = 0
  encryptTotalCount.value = unencryptedCount.value
  encryptCurrentFile.value = ""
  const startedAt = Date.now()
  try {
    const result = await encryptAllVideos(
      plugin,
      encryptPassword.value,
      (current, total, fileName) => {
        encryptCurrentIndex.value = current
        encryptTotalCount.value = total
        encryptCurrentFile.value = fileName
      },
    )
    encryptResult.value = result
    // 审计边界：整批加密结束后记一条（成功/失败数与警告数），不记密码、不逐文件记
    reportVideoAction(t, startedAt, { success: result.success, failed: result.failed }, {
      action: "video.encrypt",
      title: t("batchEncrypt"),
      facts: result.warnings.length
        ? [{ label: t("logFactWarnings"), value: String(result.warnings.length) }]
        : [],
      failureMessage: t("logEncryptFailed"),
    })
  } catch (error) {
    encryptResult.value = {
      success: 0,
      failed: encryptTotalCount.value,
      errors: [getErrorMessage(error)],
      warnings: [],
    }
    reportVideoAction(t, startedAt, { success: 0, failed: encryptTotalCount.value }, {
      action: "video.encrypt",
      title: t("batchEncrypt"),
      failureMessage: t("logEncryptFailed"),
    })
  } finally {
    encryptProgress.value = false
  }
  await loadLibrary()
}

function showBatchDecryptDialog() {
  if (!ensureIdle()) return
  if (encryptedCount.value === 0) return
  decryptPassword.value = ""
  decryptResult.value = null
  decryptProgress.value = false
  decryptDialogVisible.value = true
}

function closeDecryptDialog() {
  if (decryptProgress.value) return
  decryptDialogVisible.value = false
  decryptPassword.value = ""
}

async function handleBatchDecrypt() {
  if (decryptProgress.value) return
  if (videos.value.some((video) => isNewEncryptedVideo(video.name)) && !decryptPassword.value) {
    showMessage(t("enterDecryptPassword"), 2000, "error")
    return
  }
  decryptProgress.value = true
  decryptResult.value = null
  decryptCurrentIndex.value = 0
  decryptTotalCount.value = encryptedCount.value
  decryptCurrentFile.value = ""
  const startedAt = Date.now()
  try {
    const result = await decryptAllVideos(
      plugin,
      decryptPassword.value,
      (current, total, fileName) => {
        decryptCurrentIndex.value = current
        decryptTotalCount.value = total
        decryptCurrentFile.value = fileName
      },
    )
    decryptResult.value = result
    // 审计边界：整批解密/解包结束后记一条（成功/失败数与警告数），不记密码、不逐文件记
    reportVideoAction(t, startedAt, { success: result.success, failed: result.failed }, {
      action: "video.decrypt",
      title: t("batchDecrypt"),
      facts: result.warnings.length
        ? [{ label: t("logFactWarnings"), value: String(result.warnings.length) }]
        : [],
      failureMessage: t("logDecryptFailed"),
    })
  } catch (error) {
    decryptResult.value = {
      success: 0,
      failed: decryptTotalCount.value,
      errors: [getErrorMessage(error)],
      warnings: [],
    }
    reportVideoAction(t, startedAt, { success: 0, failed: decryptTotalCount.value }, {
      action: "video.decrypt",
      title: t("batchDecrypt"),
      failureMessage: t("logDecryptFailed"),
    })
  } finally {
    decryptProgress.value = false
  }
  await loadLibrary()
}

// ==================== 视频合并 ====================
function showMergeDialog() {
  if (!ensureIdle()) return
  if (!hasFFmpeg.value) {
    showMessage(t("ffmpegNotAvailableMerge"), 3000, "error")
    return
  }
  mergeSelectedVideos.value = []
  mergeOutputName.value = "merged_video.mp4"
  mergeProgress.value = false
  mergeProgressPercent.value = 0
  mergeResult.value = null
  mergeDialogVisible.value = true
}

function closeMergeDialog() {
  if (mergeProgress.value) return
  mergeDialogVisible.value = false
}

function isVideoSelected(video: VideoData): boolean {
  return mergeSelectedVideos.value.some((item) => item.path === video.path)
}

function toggleMergeVideo(video: VideoData) {
  if (mergeProgress.value) return
  const index = mergeSelectedVideos.value.findIndex((item) => item.path === video.path)
  if (index >= 0) mergeSelectedVideos.value.splice(index, 1)
  else mergeSelectedVideos.value.push(video)
}

function removeMergeVideo(index: number) {
  if (mergeProgress.value) return
  mergeSelectedVideos.value.splice(index, 1)
}

async function handleMergeVideos() {
  if (mergeProgress.value) return
  if (mergeSelectedVideos.value.length < 2) {
    showMessage(t("needTwoVideos"), 2000, "error")
    return
  }
  mergeProgress.value = true
  mergeProgressPercent.value = 0
  mergeResult.value = null
  const controller = new AbortController()
  operationAbort = controller
  const inputCount = mergeSelectedVideos.value.length
  const outputLabel = mergeOutputName.value
  // buildVideoPath 通过后才开始计时：文件名非法属于动作开始前的校验失败，不记
  let startedAt = 0
  try {
    const videoPaths = mergeSelectedVideos.value.map((video) => video.path)
    const outputPath = await buildVideoPath(mergeOutputName.value)
    startedAt = Date.now()
    const result = await mergeVideos({
      videoPaths,
      outputPath,
      signal: controller.signal,
      onProgress: (progress) => {
        mergeProgressPercent.value = progress
      },
    })
    const mergeFacts = [{ label: t("logFactInputs"), value: String(inputCount) }]
    if (result.success) {
      mergeResult.value = { success: true, outputPath: result.outputPath }
      showMessage(t("mergeSuccessMsg"), 3000, "info")
      await loadLibrary()
      // 审计边界：合并产物已提交并落盘后记一条（输入数 + 输出文件名）
      reportVideoAction(t, startedAt, { success: 1, failed: 0 }, {
        action: "video.merge",
        title: t("mergeVideos"),
        target: baseName(result.outputPath || outputPath),
        facts: mergeFacts,
      })
    } else if (result.aborted) {
      // 已开始后被中断（如面板卸载触发取消）：记 cancelled，不算失败
      reportVideoAction(t, startedAt, { success: 0, failed: 0 }, {
        action: "video.merge",
        title: t("mergeVideos"),
        outcome: "cancelled",
      })
    } else {
      const message = getErrorMessage(result.error)
      mergeResult.value = { success: false, error: message }
      showMessage(t("mergeFailedMsg", { msg: message }), 5000, "error")
      reportVideoAction(t, startedAt, { success: 0, failed: 1 }, {
        action: "video.merge",
        title: t("mergeVideos"),
        target: outputLabel,
        facts: mergeFacts,
        failureMessage: t("logMergeFailed"),
      })
    }
  } catch (error) {
    const message = getErrorMessage(error)
    mergeResult.value = { success: false, error: message }
    showMessage(t("mergeFailedMsg", { msg: message }), 5000, "error")
    if (startedAt > 0) {
      reportVideoAction(t, startedAt, { success: 0, failed: 1 }, {
        action: "video.merge",
        title: t("mergeVideos"),
        target: outputLabel,
        facts: [{ label: t("logFactInputs"), value: String(inputCount) }],
        failureMessage: t("logMergeFailed"),
      })
    }
  } finally {
    mergeProgress.value = false
    operationAbort = null
  }
}

// ==================== 视频音频合并 ====================
async function showMergeAudioDialog() {
  if (!ensureIdle()) return
  if (!hasFFmpeg.value) {
    showMessage(t("ffmpegNotAvailableAudioMerge"), 3000, "error")
    return
  }
  audioFiles.value = await getAudioList()
  selectedVideoForMerge.value = ""
  selectedAudioForMerge.value = ""
  mergeAudioOutputName.value = "video_with_audio.mp4"
  mergeAudioProgress.value = false
  mergeAudioProgressPercent.value = 0
  mergeAudioResult.value = null
  mergeAudioDialogVisible.value = true
}

function closeMergeAudioDialog() {
  if (mergeAudioProgress.value) return
  mergeAudioDialogVisible.value = false
}

async function handleMergeVideoAudio() {
  if (mergeAudioProgress.value) return
  if (!selectedVideoForMerge.value || !selectedAudioForMerge.value) {
    showMessage(t("needVideoAudioFiles"), 2000, "error")
    return
  }
  mergeAudioProgress.value = true
  mergeAudioProgressPercent.value = 0
  mergeAudioResult.value = null
  const controller = new AbortController()
  operationAbort = controller
  const outputLabel = mergeAudioOutputName.value
  // buildVideoPath 通过后才开始计时：文件名非法属于动作开始前的校验失败，不记
  let startedAt = 0
  try {
    const outputPath = await buildVideoPath(mergeAudioOutputName.value)
    startedAt = Date.now()
    const result = await mergeVideoAudio({
      videoPath: selectedVideoForMerge.value,
      audioPath: selectedAudioForMerge.value,
      outputPath,
      signal: controller.signal,
      onProgress: (progress) => {
        mergeAudioProgressPercent.value = progress
      },
    })
    // 输入固定为 1 个视频 + 1 个音频
    const audioMergeFacts = [{ label: t("logFactInputs"), value: "2" }]
    if (result.success) {
      mergeAudioResult.value = { success: true, outputPath: result.outputPath }
      showMessage(t("audioMergeSuccessMsg"), 3000, "info")
      await loadLibrary()
      // 审计边界：音视频合并产物已提交并落盘后记一条（输入数 + 输出文件名）
      reportVideoAction(t, startedAt, { success: 1, failed: 0 }, {
        action: "video.mergeAudio",
        title: t("mergeVideoAudio"),
        target: baseName(result.outputPath || outputPath),
        facts: audioMergeFacts,
      })
    } else if (result.aborted) {
      // 已开始后被中断（如面板卸载触发取消）：记 cancelled，不算失败
      reportVideoAction(t, startedAt, { success: 0, failed: 0 }, {
        action: "video.mergeAudio",
        title: t("mergeVideoAudio"),
        outcome: "cancelled",
      })
    } else {
      const message = getErrorMessage(result.error)
      mergeAudioResult.value = { success: false, error: message }
      showMessage(t("audioMergeFailedMsg", { msg: message }), 5000, "error")
      reportVideoAction(t, startedAt, { success: 0, failed: 1 }, {
        action: "video.mergeAudio",
        title: t("mergeVideoAudio"),
        target: outputLabel,
        facts: audioMergeFacts,
        failureMessage: t("logMergeFailed"),
      })
    }
  } catch (error) {
    const message = getErrorMessage(error)
    mergeAudioResult.value = { success: false, error: message }
    showMessage(t("audioMergeFailedMsg", { msg: message }), 5000, "error")
    if (startedAt > 0) {
      reportVideoAction(t, startedAt, { success: 0, failed: 1 }, {
        action: "video.mergeAudio",
        title: t("mergeVideoAudio"),
        target: outputLabel,
        facts: [{ label: t("logFactInputs"), value: "2" }],
        failureMessage: t("logMergeFailed"),
      })
    }
  } finally {
    mergeAudioProgress.value = false
    operationAbort = null
  }
}

// ==================== 视频压缩 ====================
function showCompressDialog() {
  if (!ensureIdle()) return
  if (!hasFFmpeg.value) {
    showMessage(t("ffmpegNotAvailableCompress"), 3000, "error")
    return
  }
  selectedVideoForCompress.value = ""
  compressMode.value = "crf"
  compressCRF.value = 23
  compressBitrate.value = "1000k"
  compressOutputName.value = "compressed_video.mp4"
  compressProgress.value = false
  compressProgressPercent.value = 0
  compressResult.value = null
  compressOriginalSize.value = 0
  compressNewSize.value = 0
  compressDialogVisible.value = true
}

function closeCompressDialog() {
  if (compressProgress.value) return
  compressDialogVisible.value = false
}

function getVideoSize(videoPath: string): number | null {
  const video = videos.value.find((item) => item.path === videoPath)
  return video ? video.size : null
}

async function handleCompressVideo() {
  if (compressProgress.value) return
  if (!selectedVideoForCompress.value) {
    showMessage(t("needVideoToCompressFile"), 2000, "error")
    return
  }
  compressProgress.value = true
  compressProgressPercent.value = 0
  compressResult.value = null
  compressOriginalSize.value = getVideoSize(selectedVideoForCompress.value) || 0
  compressNewSize.value = 0
  const controller = new AbortController()
  operationAbort = controller
  const outputLabel = compressOutputName.value
  // 只记压缩模式与参数；不记视频内容
  const modeFacts = [{
    label: t("compressMode"),
    value: compressMode.value === "crf" ? `CRF ${compressCRF.value}` : compressBitrate.value,
  }]
  // buildVideoPath 通过后才开始计时：文件名非法属于动作开始前的校验失败，不记
  let startedAt = 0
  try {
    const outputPath = await buildVideoPath(compressOutputName.value)
    startedAt = Date.now()
    const result = await compressVideo({
      inputPath: selectedVideoForCompress.value,
      outputPath,
      crf: compressMode.value === "crf" ? compressCRF.value : undefined,
      bitrate: compressMode.value === "bitrate" ? compressBitrate.value : undefined,
      signal: controller.signal,
      onProgress: (progress) => {
        compressProgressPercent.value = progress
      },
    })
    if (result.success) {
      const producedPath = result.outputPath || outputPath
      await loadLibrary()
      const produced = videos.value.find((video) => video.path === producedPath)
      compressNewSize.value = produced?.size || 0
      compressResult.value = { success: true, outputPath: producedPath }
      showMessage(t("compressSuccessMsg"), 3000, "info")
      // 审计边界：压缩产物已提交并落盘后记一条（模式 + 输出文件名）
      reportVideoAction(t, startedAt, { success: 1, failed: 0 }, {
        action: "video.compress",
        title: t("compressVideo"),
        target: baseName(producedPath),
        facts: modeFacts,
      })
    } else if (result.aborted) {
      // 已开始后被中断（如面板卸载触发取消）：记 cancelled，不算失败
      reportVideoAction(t, startedAt, { success: 0, failed: 0 }, {
        action: "video.compress",
        title: t("compressVideo"),
        outcome: "cancelled",
      })
    } else {
      const message = getErrorMessage(result.error)
      compressResult.value = { success: false, error: message }
      showMessage(t("compressFailedMsg", { msg: message }), 5000, "error")
      reportVideoAction(t, startedAt, { success: 0, failed: 1 }, {
        action: "video.compress",
        title: t("compressVideo"),
        target: outputLabel,
        facts: modeFacts,
        failureMessage: t("logCompressFailed"),
      })
    }
  } catch (error) {
    const message = getErrorMessage(error)
    compressResult.value = { success: false, error: message }
    showMessage(t("compressFailedMsg", { msg: message }), 5000, "error")
    if (startedAt > 0) {
      reportVideoAction(t, startedAt, { success: 0, failed: 1 }, {
        action: "video.compress",
        title: t("compressVideo"),
        target: outputLabel,
        facts: modeFacts,
        failureMessage: t("logCompressFailed"),
      })
    }
  } finally {
    compressProgress.value = false
    operationAbort = null
  }
}

// ==================== FFmpeg 路径设置 ====================
function showFFmpegPathDialog() {
  currentFFmpegPath.value = getCurrentFFmpegPath()
  customFFmpegPath.value = ""
  ffmpegTestResult.value = null
  ffmpegPathDialogVisible.value = true
}

function closeFFmpegPathDialog() {
  ffmpegPathDialogVisible.value = false
}

async function testFFmpegPath() {
  if (!customFFmpegPath.value.trim()) {
    showMessage(t("enterFFmpegPath"), 2000, "error")
    return
  }
  const ok = await testFFmpegExecutable(customFFmpegPath.value)
  ffmpegTestResult.value = ok ? "success" : "failed"
  showMessage(t(ok ? "ffmpegPathValid" : "ffmpegPathInvalid"), 2000, ok ? "info" : "error")
}

async function saveFFmpegPath() {
  if (!customFFmpegPath.value.trim()) {
    showMessage(t("enterFFmpegPath"), 2000, "error")
    return
  }
  if (!setFFmpegPath(customFFmpegPath.value)) {
    showMessage(t("ffmpegPathSaveFailed"), 2000, "error")
    return
  }
  await refreshFFmpegState()
  showMessage(t("ffmpegPathSaved"), 2000, "info")
  closeFFmpegPathDialog()
}

async function resetFFmpegPath() {
  clearFFmpegPath()
  await refreshFFmpegState()
  showMessage(t("ffmpegPathReset"), 2000, "info")
}

function showDownloadDialog() {
  downloadDialogVisible.value = true
}

function closeDownloadDialog() {
  downloadDialogVisible.value = false
}
</script>

<style scoped lang="scss">
@use "./styles/panel.scss";

.video-error-text {
  color: var(--b3-theme-error);
}
</style>
