<!-- 单词查询面板 — 输入、高级选项、结果展示、复制/播放/导出操作 -->
<template>
  <div class="word-query-mode-content">
    <!-- 输入区：输入框 + 查询 + 高级选项 -->
    <div class="input-section">
      <div class="input-wrapper">
        <Input
          v-model="searchWord"
          class="search-input"
          :placeholder="i18n.enterWordPlaceholder || '输入单词或词语，2秒后自动查询...'"
          @keydown.enter="handleQuery('manual')"
        />
        <Button
          class="query-btn"
          variant="primary"
          size="small"
          :disabled="isLoading"
          :loading="isLoading"
          @click="handleQuery('manual')"
        >
          <IconWrapper
            name="search"
            :size="16"
          />
          {{ i18n.query || '查询' }}
        </Button>
        <Button
          class="advanced-toggle"
          variant="ghost"
          size="xsmall"
          :title="i18n.advancedOptions || '高级选项'"
          :aria-pressed="advancedOpen"
          @click="advancedOpen = !advancedOpen"
        >
          <IconWrapper
            name="generalSettings"
            :size="16"
          />
        </Button>
      </div>
    </div>

    <!-- 高级选项：单行紧凑排布（发音类型 + 自动播放） -->
    <div
      v-if="advancedOpen"
      class="advanced-panel"
    >
      <div class="advanced-item">
        <span class="advanced-label">
          <IconWrapper
            name="pronunciation"
            :size="14"
          />
          {{ i18n.pronunciation || '发音设置' }}
        </span>
        <!-- 发音类型单选组（同组共用 name，方向键与 ARIA 语义方生效） -->
        <div class="option-row">
          <RadioButton
            name="wordquery-pronunciation"
            :model-value="pronunciationType"
            value="uk"
            size="xsmall"
            :label="i18n.britishPronunciation || '英式发音'"
            @update:model-value="pronunciationType = toPronunciationType($event)"
          />
          <RadioButton
            name="wordquery-pronunciation"
            :model-value="pronunciationType"
            value="us"
            size="xsmall"
            :label="i18n.americanPronunciation || '美式发音'"
            @update:model-value="pronunciationType = toPronunciationType($event)"
          />
        </div>
      </div>
      <Checkbox
        v-model="autoPlayPronunciation"
        class="advanced-item"
        size="xsmall"
        :label="i18n.autoPlayPronunciation || '查询后自动播放发音'"
      />
    </div>

    <div class="query-content">
      <div
        v-if="isLoading"
        class="query-loading"
      >
        <div class="loading-spinner" />
        <p>{{ i18n.querying || '正在查询...' }}</p>
      </div>

      <div
        v-else-if="errorMessage"
        class="query-error"
      >
        <IconWrapper
          name="error"
          :size="20"
        />
        <p>{{ errorMessage }}</p>
      </div>

      <div
        v-else-if="queryResult"
        class="query-result"
      >
        <div class="result-rows">
          <div class="result-row">
            <span class="row-label">{{ i18n.wordLabel || '单词' }}</span>
            <span class="row-value">{{ extractWord }}</span>
          </div>
          <div
            v-if="extractContentParts.phonetic"
            class="result-row"
          >
            <span class="row-label">{{ i18n.phoneticLabel || '音标' }}</span>
            <span class="row-value">{{ extractContentParts.phonetic }}</span>
          </div>
          <div
            v-if="extractContentParts.meaning"
            class="result-row"
          >
            <span class="row-label">{{ i18n.meaningLabel || '释义' }}</span>
            <span class="row-value">{{ extractContentParts.meaning }}</span>
          </div>
          <div
            v-if="extractContentParts.pronunciation"
            class="result-row"
          >
            <span class="row-label">{{ i18n.homophonicLabel || '谐音' }}</span>
            <span class="row-value">{{ extractContentParts.pronunciation }}</span>
          </div>
          <div
            v-if="extractContentParts.example"
            class="result-row"
          >
            <span class="row-label">{{ i18n.exampleLabel || '例句' }}</span>
            <span class="row-value">{{ extractContentParts.example }}</span>
          </div>
        </div>
        <div class="result-actions">
          <div ref="copyDropdownRef">
            <Button
              variant="secondary"
              size="xsmall"
              @click="toggleCopyOptions"
            >
              <IconWrapper
                name="contentCopy"
                :size="16"
              />
              {{ i18n.copy || '复制' }}
              <IconWrapper
                name="down"
                :size="12"
              />
            </Button>
            <div v-show="showCopyOptions">
              <Button
                variant="ghost"
                size="xsmall"
                @click="handleCopy('all')"
              >
                {{ i18n.copyAll || '复制全部' }}
              </Button>
              <Button
                variant="ghost"
                size="xsmall"
                @click="handleCopy('phonetic')"
              >
                {{ i18n.copyPhonetic || '复制音标' }}
              </Button>
              <Button
                variant="ghost"
                size="xsmall"
                @click="handleCopy('meaning')"
              >
                {{ i18n.copyMeaning || '复制释义' }}
              </Button>
              <Button
                v-if="extractContentParts.english"
                variant="ghost"
                size="xsmall"
                @click="handleCopy('english')"
              >
                {{ i18n.copyEnglish || '复制英文' }}
              </Button>
              <Button
                variant="ghost"
                size="xsmall"
                @click="handleCopy('pronunciation')"
              >
                {{ i18n.copyPronunciation || '复制谐音' }}
              </Button>
              <Button
                variant="ghost"
                size="xsmall"
                @click="handleCopy('example')"
              >
                {{ i18n.copyExample || '复制例句' }}
              </Button>
            </div>
          </div>

          <Button
            variant="secondary"
            size="xsmall"
            @click="playPronunciation(searchWord)"
          >
            <IconWrapper
              name="play"
              :size="16"
            />
            {{ i18n.play || '播放' }}
          </Button>

          <Button
            variant="secondary"
            size="xsmall"
            @click="handleExport"
          >
            <IconWrapper
              name="up"
              :size="16"
            />
            {{ i18n.export || '导出' }}
          </Button>

          <Button
            variant="ghost"
            size="xsmall"
            @click="clearResult"
          >
            <IconWrapper
              name="delete"
              :size="16"
            />
            {{ i18n.clear || '清除' }}
          </Button>
        </div>
      </div>

      <div
        v-else
        class="query-empty"
      >
        <div class="empty-icon">
          <IconWrapper
            name="wordQuery"
            :size="48"
          />
        </div>
        <p>{{ i18n.enterWordHint || '输入中英文单词或词语查询释义、音标、谐音等信息' }}</p>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { WordQueryComponentProps } from "../types"
import {
  onMounted,
  onUnmounted,
  ref,
} from "vue"
import Button from "@/components/Button.vue"
import Checkbox from "@/components/Checkbox.vue"
import IconWrapper from "@/components/IconWrapper.vue"
import Input from "@/components/Input.vue"
import RadioButton from "@/components/RadioButton.vue"
import { useSettings } from "../composables/useSettings"
import { useWordQuery } from "../composables/useWordQuery"

const props = defineProps<WordQueryComponentProps>()

const i18n = props.i18n

/** RadioButton 载荷收窄为发音类型：非枚举值回退 "uk"（与 useSettings 默认值一致） */
function toPronunciationType(value: unknown): "uk" | "us" {
  return value === "us" ? "us" : "uk"
}

// 设置（发音偏好）
const {
  pronunciationType,
  autoPlayPronunciation,
  init: initSettings,
} = useSettings(props.plugin)

// 查询核心逻辑
const {
  searchWord,
  queryResult,
  isLoading,
  errorMessage,
  showCopyOptions,
  extractWord,
  extractContentParts,
  handleQuery,
  clearResult,
  playPronunciation,
  toggleCopyOptions,
  copyResult,
  exportContent,
  clearTimer,
  handleClickOutside,
} = useWordQuery(props.plugin, pronunciationType, autoPlayPronunciation, i18n)

// 高级选项面板展开态
const advancedOpen = ref(false)

// 复制（传递 i18n 给 composable）
const handleCopy = (type: string) => {
  copyResult(type, i18n)
}

// 导出（下载 Markdown 文件）
const handleExport = () => {
  exportContent(i18n)
}

// 点击外部关闭复制下拉
const copyDropdownRef = ref<HTMLElement | null>(null)
const onClickOutside = (event: Event) => {
  handleClickOutside(event, copyDropdownRef)
}

onMounted(async () => {
  document.addEventListener("click", onClickOutside)
  await initSettings()
})

onUnmounted(() => {
  document.removeEventListener("click", onClickOutside)
  speechSynthesis.cancel()
  clearTimer()
})
</script>

<style scoped lang="scss">
@use "../styles/WordQueryPanel.scss";
</style>
