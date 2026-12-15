<!-- 单词阅读功能 - 打字练习组件 -->
<template>
  <div class="typing-practice">
    <div class="typing-controls">
      <div class="typing-controls__options">
        <ToggleButton
          :model-value="caseInsensitive"
          size="xsmall"
          :on-label="t.caseInsensitive"
          :off-label="t.caseSensitive"
          :title="caseInsensitive ? t.typingTitleCaseInsensitive : t.typingTitleCaseSensitive"
          @update:model-value="emit('update:caseInsensitive', $event)"
        />
        <!-- 切换按钮提示："当前：输错立即重试" / "当前：输错稍后重试" -->
        <ToggleButton
          :model-value="instantReset"
          size="xsmall"
          :on-label="t.instantReset"
          :off-label="t.delayedReset"
          on-icon="refresh"
          off-icon="refresh"
          :title="instantReset ? t.typingTitleInstantReset : t.typingTitleDelayedReset"
          @update:model-value="emit('update:instantReset', $event)"
        />
        <ToggleButton
          :model-value="coverMode"
          size="xsmall"
          :on-label="t.coverMode"
          :off-label="t.revealMode"
          on-icon="eyeOff"
          off-icon="eye"
          :title="coverMode ? t.typingTitleCoverMode : t.typingTitleRevealMode"
          @update:model-value="emit('update:coverMode', $event)"
        />
        <ToggleButton
          :model-value="timerEnabled"
          size="xsmall"
          :on-label="t.typingTimerOn"
          :off-label="t.typingTimerOff"
          on-icon="timerOutline"
          off-icon="timerOutline"
          :title="timerEnabled ? t.typingTitleTimerOn : t.typingTitleTimerOff"
          @update:model-value="emit('update:timerEnabled', $event)"
        />
        <!-- 标记过滤开关："隐藏标记" / "显示标记" -->
        <ToggleButton
          :model-value="hideMarked"
          size="xsmall"
          :on-label="t.typingHideMarkedOn"
          :off-label="t.typingHideMarkedOff"
          on-icon="eyeOff"
          off-icon="eye"
          :title="hideMarked ? t.typingTitleHideMarkedOn : t.typingTitleHideMarkedOff"
          @update:model-value="emit('update:hideMarked', $event)"
        />
      </div>
      <div class="typing-controls__config">
        <span class="typing-session-config__label">{{ t.sessionSizeLabel }}</span>
        <Button
          class="typing-session-config__btn"
          variant="secondary"
          size="xsmall"
          @click="changeSessionSize(-5)"
        >
          −
        </Button>
        <span class="typing-session-config__value">{{ sessionSize }}</span>
        <Button
          class="typing-session-config__btn"
          variant="secondary"
          size="xsmall"
          @click="changeSessionSize(5)"
        >
          +
        </Button>
        <span class="typing-session-config__unit">{{ t.typingCardUnit }}</span>
      </div>
    </div>

    <div class="typing-area">
      <div class="typing-hint">
        {{ t.typeTheWord }}:
      </div>

      <div class="typing-target">
        <span
          v-for="(char, i) in targetChars"
          :key="i"
          class="typing-char"
          :class="charClass(i)"
        >{{ coverMode && typedWord.length <= i ? '_' : char }}</span>
      </div>

      <div
        v-if="currentCard"
        class="typing-reference"
      >
        <p class="typing-reference__content">{{ currentCard.content }}</p>
        <div class="typing-reference__footer">
          <FlashcardMeta
            :card="currentCard"
            :i18n="i18n"
          />
          <!-- 标记当前词按钮："标记后边学边写不显示" / "已标记：边学边写中隐藏，点击恢复" -->
          <FlashcardActions
            :card="currentCard"
            :i18n="i18n"
            show-mark
            :show-copy="false"
            :show-edit="false"
            :show-delete="false"
            :icon-size="12"
            @toggleTypingHidden="emit('toggleHidden', $event)"
            @play="emit('play', $event)"
          />
        </div>
      </div>

      <div class="typing-input-wrapper">
        <Input
          ref="inputEl"
          class="typing-input"
          :model-value="typedWord"
          :placeholder="typingPlaceholder"
          size="large"
          autocomplete="off"
          autocapitalize="off"
          :spellcheck="false"
          @update:model-value="onTypedInput"
          @keydown="handleKeydown"
          @focus="onFocus"
          @blur="onBlur"
        />
      </div>

      <div
        v-if="resultState !== 'idle'"
        class="typing-result"
        :class="`typing-result--${resultState}`"
      >
        <template v-if="resultState === 'correct'">
          <IconWrapper
            name="success"
            :size="20"
          />
          <span>{{ t.correct }}</span>
          <IconWrapper
            v-if="streak >= 2"
            name="warning"
            :size="14"
            class="typing-streak"
          /> x{{ streak }}
        </template>
        <template v-else-if="resultState === 'incorrect'">
          <span>{{ coverMode ? currentCard?.title : typedWord }}</span>
          <Button
            variant="ghost"
            size="xsmall"
            icon="refreshLeft"
            :iconSize="14"
            :title="t.retryTyping"
            @click="resetTyping"
          />
        </template>
      </div>
    </div>

    <CardNavigation
      :current-index="currentIndex"
      :total-cards="totalCards"
      :i18n="i18n"
      show-skip
      @previous="emit('previous')"
      @next="emit('next')"
      @random="emit('random')"
      @skip="emit('skip')"
    />

    <div
      v-if="sessionTotal > 0"
      class="typing-session-stats"
    >
      <span>{{ sessionCorrect }} / {{ sessionTotal }}</span>
      <span class="typing-session-stats__sep">·</span>
      <span>{{ correctPercent }}%</span>
      <IconWrapper
        v-if="streak >= 2"
        name="warning"
        :size="12"
        class="typing-streak typing-streak--inline"
      /> x{{ streak }}
      <template v-if="timerEnabled">
        <span class="typing-session-stats__sep">·</span>
        <span class="typing-timer"><IconWrapper name="timerOutline" :size="12" class="typing-timer__icon" /> {{ formatDuration(elapsedSeconds) }}</span>
      </template>
    </div>

    <div
      v-if="roundComplete"
      class="typing-round-summary"
    >
      <div class="typing-round-summary__title">
        {{ t.roundComplete }}
      </div>
      <div class="typing-round-summary__stats">
        <span>{{ sessionCorrect }} / {{ sessionTotal }} {{ t.summaryCorrect }}</span>
        <span class="typing-session-stats__sep">·</span>
        <span>{{ correctPercent }}%</span>
        <template v-if="timerEnabled">
          <span class="typing-session-stats__sep">·</span>
          <span><IconWrapper name="timerOutline" :size="12" class="typing-timer__icon" /> {{ formatDuration(elapsedSeconds) }}</span>
        </template>
      </div>
      <Button
        variant="primary"
        size="xsmall"
        @click="emit('restartRound')"
      >
        {{ t.startNextRound }}
      </Button>
    </div>
  </div>
</template>

<script setup lang="ts">
import type {
  Flashcard,
  I18n,
} from "../types"
import {
  computed,
  nextTick,
  onUnmounted,
  ref,
  watch,
} from "vue"
import Button from "@/components/Button.vue"
import IconWrapper from "@/components/IconWrapper.vue"
import Input from "@/components/Input.vue"
import ToggleButton from "@/components/ToggleButton.vue"
import { useI18n } from "../composables/useI18n"
import {
  calculatePercent,
  formatDuration,
} from "../utils"
import CardNavigation from "./CardNavigation.vue"
import FlashcardActions from "./FlashcardActions.vue"
import FlashcardMeta from "./FlashcardMeta.vue"

const props = defineProps<{
  currentCard: Flashcard | null
  currentIndex: number
  totalCards: number
  caseInsensitive: boolean
  instantReset: boolean
  coverMode: boolean
  timerEnabled: boolean
  hideMarked: boolean
  sessionSize: number
  sessionTotal: number
  sessionCorrect: number
  roundComplete: boolean
  i18n: I18n
}>()

const emit = defineEmits<{
  "play": [card: Flashcard | null]
  "previous": []
  "next": []
  "random": []
  "skip": []
  "correct": [card: Flashcard | null]
  "wrong": [card: Flashcard | null]
  "restartRound": []
  "update:caseInsensitive": [value: boolean]
  "update:instantReset": [value: boolean]
  "update:coverMode": [value: boolean]
  "update:timerEnabled": [value: boolean]
  "update:hideMarked": [value: boolean]
  "update:sessionSize": [value: number]
  "toggleHidden": [card: Flashcard]
}>()

const t = useI18n(props.i18n)

/** 会话大小合法范围 */
const MIN_SESSION_SIZE = 5
const MAX_SESSION_SIZE = 100

const inputEl = ref<InstanceType<typeof Input> | null>(null)
const typedWord = ref("")
const isFocused = ref(false)
const resultState = ref<"idle" | "correct" | "incorrect">("idle")
const streak = ref(0)
const elapsedSeconds = ref(0)
let timerInterval: ReturnType<typeof setInterval> | null = null
let correctTimeout: ReturnType<typeof setTimeout> | null = null
let resetTimeout: ReturnType<typeof setTimeout> | null = null

function startTimer() {
  if (timerInterval) return
  timerInterval = setInterval(() => {
    elapsedSeconds.value++
  }, 1000)
}

function stopTimer() {
  if (timerInterval) {
    clearInterval(timerInterval)
    timerInterval = null
  }
}

function resetTimer() {
  stopTimer()
  elapsedSeconds.value = 0
}

function changeSessionSize(delta: number) {
  const next = Math.max(MIN_SESSION_SIZE, Math.min(MAX_SESSION_SIZE, props.sessionSize + delta))
  emit("update:sessionSize", next)
}

const targetWord = computed(() => props.currentCard?.title || "")

const targetChars = computed(() => targetWord.value.split(""))

const correctPercent = computed(() =>
  calculatePercent(props.sessionCorrect, props.sessionTotal),
)

/** 根据大小写敏感设置返回用于比较的字符（对越界取到的 undefined 容错） */
function normalizeChar(ch: string | undefined): string {
  const c = ch ?? ""
  return props.caseInsensitive ? c.toLowerCase() : c
}

const typingPlaceholder = computed(() => {
  if (!isFocused.value && !typedWord.value) {
    return t.value.clickToStartTyping
  }
  return ""
})

function onTypedInput(value: string | number | null) {
  typedWord.value = value == null ? "" : String(value)
}

function charClass(index: number) {
  if (typedWord.value.length <= index) return ""
  return normalizeChar(typedWord.value[index]) === normalizeChar(targetChars.value[index])
    ? "typing-char--correct"
    : "typing-char--incorrect"
}

function handleKeydown(e: KeyboardEvent) {
  if (e.key === "Escape") {
    resetTyping()
    return
  }
  if (e.key === "Enter") {
    checkCompletion()
  }
}

function onFocus() {
  isFocused.value = true
}

function onBlur() {
  isFocused.value = false
}

function checkCompletion() {
  if (!typedWord.value) return
  const typed = props.caseInsensitive ? typedWord.value.toLowerCase() : typedWord.value
  const target = props.caseInsensitive ? targetWord.value.toLowerCase() : targetWord.value
  if (typed === target) {
    streak.value++
    stopTimer()
    resultState.value = "correct"
    emit("correct", props.currentCard)
    if (correctTimeout) clearTimeout(correctTimeout)
    correctTimeout = setTimeout(() => {
      emit("skip")
    }, 600)
  } else {
    streak.value = 0
    emit("wrong", props.currentCard)
    resultState.value = "incorrect"
    if (resetTimeout) clearTimeout(resetTimeout)
    resetTimeout = setTimeout(() => {
      resetTyping()
    }, 1200)
  }
}

function resetTyping() {
  typedWord.value = ""
  resultState.value = "idle"
  nextTick(() => {
    inputEl.value?.focus()
  })
}

watch(
  () => props.currentIndex,
  () => {
    resetTyping()
  },
)

// 队列原位移除/重建可能保持索引数值不变而仅换卡对象（如练习中标记当前词），
// 仅靠 currentIndex watch 会把已输入状态残留到新词上；同时清掉未触发的对错
// 延迟回调（如答对后 600ms 的跳卡），防止作用于新词
watch(
  () => props.currentCard,
  () => {
    if (correctTimeout) clearTimeout(correctTimeout)
    if (resetTimeout) clearTimeout(resetTimeout)
    correctTimeout = null
    resetTimeout = null
    resetTyping()
  },
)

watch(
  () => props.roundComplete,
  (val) => {
    if (val) stopTimer()
  },
)

watch(
  () => props.sessionTotal,
  (val) => {
    // 新一轮开始（sessionTotal 重置为 0）时重置计时器
    if (val === 0) resetTimer()
  },
)

// 组件卸载时清理所有定时器，防止内存泄漏与悬空回调
onUnmounted(() => {
  stopTimer()
  if (correctTimeout) clearTimeout(correctTimeout)
  if (resetTimeout) clearTimeout(resetTimeout)
})

watch(typedWord, (val) => {
  if (resultState.value !== "idle") {
    resultState.value = "idle"
  }
  // 开始计时：首次输入字符时
  if (props.timerEnabled && val.length === 1 && !timerInterval) {
    startTimer()
  }
  // instantReset: 每个字符输入时立即校验，错误则清空重来
  // 边界守卫：答对后跳卡延迟窗口内继续输入可能超过目标长度，越界不校验
  if (props.instantReset && val.length > 0 && val.length <= targetChars.value.length) {
    if (normalizeChar(val[val.length - 1]) !== normalizeChar(targetChars.value[val.length - 1])) {
      streak.value = 0
      emit("wrong", props.currentCard)
      resetTyping()
      return
    }
  }
  // 目标词为空（队列空）时不触发判定，避免污染统计
  if (targetWord.value.length > 0 && val.length >= targetWord.value.length) {
    checkCompletion()
  }
})
</script>

<style scoped lang="scss">
@use '../styles/TypingPractice.scss';
</style>
