<!-- 视频下载对话框组件（yt-dlp） -->
<template>
  <Teleport to="body">
  <Dialog
    :visible="visible"
    :header="t('downloadTitle')"
    :closable="!downloadProgress"
    :dismissable-mask="!downloadProgress"
    :close-on-escape="!downloadProgress"
    @update:visible="handleDialogVisible"
  >
    <div class="form-group">
      <label>{{ t("ytdlpPath") }}</label>
      <div class="path-input-group">
        <Input
          v-model="currentYtdlpPath"
          :placeholder="t('ytdlpPathPlaceholder')"
          :disabled="downloadProgress"
        />
        <Button
          variant="secondary"
          size="xsmall"
          :disabled="downloadProgress || !currentYtdlpPath"
          @click="testYtdlpPath"
        >
          {{ t("test") }}
        </Button>
        <Button
          variant="secondary"
          size="xsmall"
          :disabled="downloadProgress || !currentYtdlpPath"
          @click="saveYtdlpPath"
        >
          {{ t("save") }}
        </Button>
      </div>
      <div
        v-if="ytdlpTestResult"
        class="form-hint"
        :class="ytdlpTestResult === 'success' ? 'video-ok-text' : 'video-error-text'"
      >
        {{ ytdlpTestResult === "success" ? t("ytdlpPathValid") : t("ytdlpPathInvalid") }}
      </div>
    </div>

    <div class="form-group">
      <label>{{ t("videoUrlLabel") }}</label>
      <Input
        v-model="downloadUrl"
        :placeholder="t('videoUrlPlaceholder')"
        :disabled="downloadProgress"
      />
      <div class="form-hint">
        {{ t("supportedSites") }}
      </div>
    </div>

    <div class="form-group">
      <label>{{ t("downloadQuality") }}</label>
      <Select
        v-model="downloadQuality"
        :options="qualityOptions"
        :disabled="downloadProgress"
      />
    </div>

    <div class="form-group">
      <label>{{ t("outputFormat") }}</label>
      <Select
        v-model="downloadFormat"
        :options="formatOptions"
        :disabled="downloadProgress"
      />
    </div>

    <div class="form-group">
      <Checkbox
        :model-value="downloadSubtitle"
        :label="t('downloadSubtitle')"
        :disabled="downloadProgress"
        @update:model-value="downloadSubtitle = Boolean($event)"
      />
      <div class="form-hint">
        {{ t("subtitleHint") }}
      </div>
    </div>

    <div
      v-if="downloadProgress"
      class="form-group"
    >
      <label>{{ t("downloadProgress") }}</label>
      <div class="progress-info">
        <div class="progress-bar">
          <div
            class="progress-fill"
            :style="{ width: `${downloadProgressPercent}%` }"
          ></div>
        </div>
        <div class="progress-text">
          {{ downloadProgressPercent }}% - {{ downloadStatus }}
        </div>
      </div>
    </div>

    <div
      v-if="downloadResult"
      class="form-group"
    >
      <div class="encrypt-info">
        <div class="info-item">
          <span class="info-label">{{ t("status") }}：</span>
          <span
            class="info-value"
            :style="{ color: downloadResult.success ? '#788c5d' : '#d97757' }"
          >
            {{ downloadResult.success ? t("downloadSuccessStatus") : t("downloadFailedStatus") }}
          </span>
        </div>
        <div
          v-if="downloadResult.fileName"
          class="info-item"
        >
          <span class="info-label">{{ t("fileName") }}</span>
          <span class="info-value">{{ downloadResult.fileName }}</span>
        </div>
        <div
          v-if="downloadResult.error"
          class="info-item"
        >
          <span class="info-label">{{ t("errorMessage") }}</span>
          <span class="info-value">{{ downloadResult.error }}</span>
        </div>
      </div>
    </div>

    <template #footer>
      <Button
        v-if="downloadProgress"
        variant="secondary"
        @click="cancelDownload"
      >
        {{ t("cancelDownload") }}
      </Button>
      <Button
        v-else
        variant="secondary"
        @click="handleDialogVisible(false)"
      >
        {{ downloadResult ? t("close") : t("cancel") }}
      </Button>
      <Button
        variant="primary"
        :disabled="downloadProgress || !downloadUrl.trim()"
        @click="handleDownloadVideo"
      >
        {{ downloadProgress ? t("downloading") : t("startDownload") }}
      </Button>
    </template>
  </Dialog>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue"
import Button from "@/components/Button.vue"
import Checkbox from "@/components/Checkbox.vue"
import Dialog from "@/components/Dialog.vue"
import Input from "@/components/Input.vue"
import Select from "@/components/Select.vue"
import { usePlugin } from "@/main"
import { getErrorMessage } from "@/utils/stringUtils"
import type { YtdlpResult } from "../utils/ytdlp"
import {
  downloadVideo,
  getCurrentYtdlpPath,
  setYtdlpPath,
  testYtdlpExecutable,
} from "../utils/ytdlp"
import { videoT } from "../utils/videoI18n"
import { reportVideoAction } from "../utils/videoOperationLog"

const props = defineProps<{
  visible: boolean
}>()

const emit = defineEmits<{
  close: []
  success: []
}>()

const plugin = usePlugin()
function t(key: string, vars?: Record<string, string | number>): string {
  return videoT(plugin, key, vars)
}

const downloadUrl = ref("")
const downloadQuality = ref<"best" | "1080p" | "720p" | "480p" | "360p">("best")
const downloadFormat = ref<"mp4" | "webm" | "mkv" | "best">("mp4")
const downloadSubtitle = ref(false)
const downloadProgress = ref(false)
const downloadProgressPercent = ref(0)
const downloadStatus = ref("")
const downloadResult = ref<YtdlpResult | null>(null)
const currentYtdlpPath = ref("")
const ytdlpTestResult = ref<"success" | "failed" | null>(null)
let abortController: AbortController | null = null

const qualityOptions = computed(() => [
  { value: "best", label: t("bestQuality") },
  { value: "1080p", label: "1080p" },
  { value: "720p", label: "720p" },
  { value: "480p", label: "480p" },
  { value: "360p", label: "360p" },
])

const formatOptions = computed(() => [
  { value: "mp4", label: t("mp4Recommended") },
  { value: "webm", label: "WebM" },
  { value: "mkv", label: "MKV" },
  { value: "best", label: t("bestFormat") },
])

watch(
  () => props.visible,
  (visible) => {
    if (!visible) return
    currentYtdlpPath.value = getCurrentYtdlpPath()
    ytdlpTestResult.value = null
    downloadUrl.value = ""
    downloadQuality.value = "best"
    downloadFormat.value = "mp4"
    downloadSubtitle.value = false
    downloadProgress.value = false
    downloadProgressPercent.value = 0
    downloadStatus.value = ""
    downloadResult.value = null
  },
)

function handleDialogVisible(visible: boolean) {
  if (visible || downloadProgress.value) return
  emit("close")
}

async function testYtdlpPath() {
  if (!currentYtdlpPath.value.trim()) return
  const ok = await testYtdlpExecutable(currentYtdlpPath.value)
  ytdlpTestResult.value = ok ? "success" : "failed"
}

function saveYtdlpPath() {
  const ok = setYtdlpPath(currentYtdlpPath.value)
  ytdlpTestResult.value = ok ? "success" : "failed"
}

function cancelDownload() {
  abortController?.abort()
  downloadStatus.value = t("cancellingDownload")
}

async function handleDownloadVideo() {
  if (downloadProgress.value) return
  const url = downloadUrl.value.trim()
  if (!url) return
  // 非法协议会被 downloadVideo 作为校验失败直接返回（尚未启动 yt-dlp），不记日志
  let urlAccepted = false
  try {
    const parsed = new URL(url)
    urlAccepted = parsed.protocol === "http:" || parsed.protocol === "https:"
  } catch {
    urlAccepted = false
  }
  downloadProgress.value = true
  downloadProgressPercent.value = 0
  downloadStatus.value = t("preparingDownload")
  downloadResult.value = null
  abortController = new AbortController()
  const startedAt = Date.now()
  // 只记下载结果的格式/文件名；URL、查询串、字幕内容一律不入日志
  const formatFact = { label: t("logFactFormat"), value: downloadFormat.value }
  try {
    const result = await downloadVideo({
      url,
      quality: downloadQuality.value,
      format: downloadFormat.value,
      subtitle: downloadSubtitle.value,
      signal: abortController.signal,
      onProgress: (progress, status) => {
        downloadProgressPercent.value = progress
        downloadStatus.value = status
      },
    })
    downloadResult.value = result
    if (result.success) {
      // 审计边界：yt-dlp 已落盘并校验输出文件后记一条（文件名 + 格式）
      reportVideoAction(t, startedAt, { success: 1, failed: 0 }, {
        action: "video.download",
        title: t("downloadVideoTitle"),
        target: result.fileName || (result.outputPath ? result.outputPath.split(/[\\/]/).pop() : undefined),
        facts: [formatFact],
      })
      emit("success")
    } else if (result.aborted) {
      // 已开始后用户取消：记 cancelled，不算失败
      reportVideoAction(t, startedAt, { success: 0, failed: 0 }, {
        action: "video.download",
        title: t("downloadVideoTitle"),
        outcome: "cancelled",
      })
    } else {
      // 校验失败（不支持的链接协议）不记；其余下载失败记一条
      if (urlAccepted) {
        reportVideoAction(t, startedAt, { success: 0, failed: 1 }, {
          action: "video.download",
          title: t("downloadVideoTitle"),
          facts: [formatFact],
          failureMessage: t("logDownloadFailed"),
        })
      }
    }
  } catch (error) {
    downloadResult.value = {
      success: false,
      error: getErrorMessage(error) || t("downloadFailedGeneric"),
    }
    reportVideoAction(t, startedAt, { success: 0, failed: 1 }, {
      action: "video.download",
      title: t("downloadVideoTitle"),
      facts: [formatFact],
      failureMessage: t("logDownloadFailed"),
    })
  } finally {
    downloadProgress.value = false
    abortController = null
  }
}
</script>

<style scoped lang="scss">
@use "../styles/VideoDownloadDialog.scss";
@use "../styles/index.scss";

.path-input-group {
  display: flex;
  gap: 8px;
  align-items: center;
}

.video-ok-text {
  color: #788c5d;
}

.video-error-text {
  color: var(--b3-theme-error);
}
</style>
