<!-- 文档字体设置面板：字体族/字号/行高/字间距/段落间距/字重 + 实时预览 -->
<template>
  <div class="document-font-settings">
    <div class="settings-container">
      <!-- 标题与说明 -->
      <div class="setting-row">
        <div class="setting-item">
          <label class="setting-label">
            <IconWrapper
              name="format"
              :size="14"
              class="label-icon"
            />
            <!-- 标题："文档字体设置" -->
            {{ i18n.documentFont }}
          </label>
          <!-- 描述："设置文档内容的字体、字号、行距等样式" -->
          <p class="setting-description">
            {{ i18n.documentFontDesc }}
          </p>
        </div>
      </div>

      <!-- 启用开关 -->
      <div class="setting-row">
        <div class="setting-item">
          <label class="setting-label">
            <!-- 标签："启用文档字体设置" -->
            {{ i18n.enableDocumentFont }}
          </label>
          <div class="toggle-container">
            <SiSwitch v-model="settings.enabled" />
            <!-- 状态文案："已启用" / "已禁用" -->
            <span class="toggle-description">
              {{ settings.enabled ? i18n.enabled : i18n.disabled }}
            </span>
          </div>
        </div>
      </div>

      <template v-if="settings.enabled">
        <!-- 字体族、字号、行高、字重交给思源原生设置；这里只保留额外排版项。 -->
        <div
          v-for="field in SLIDER_FIELDS"
          :key="field.key"
          class="setting-row"
        >
          <div class="setting-item">
            <label class="setting-label">
              <IconWrapper
                :name="field.icon"
                :size="13"
                class="label-icon"
              />
              <!-- 标签："字体大小" / "行高" / "字间距" / "段落间距" -->
              {{ i18n[field.labelKey] }}
            </label>
            <SettingSlider
              v-model="settings[field.key]"
              :min="field.min"
              :max="field.max"
              :step="field.step"
              :format-value="(v: number) => `${v}${field.unit}`"
            />
            <div
              v-if="field.presets"
              class="preset-buttons"
            >
              <button
                v-for="preset in field.presets"
                :key="preset"
                class="preset-btn"
                :class="[{ active: Math.abs(settings[field.key] - preset) < 0.01 }]"
                @click="settings[field.key] = preset"
              >
                {{ preset }}{{ field.unit }}
              </button>
            </div>
          </div>
        </div>

        <!-- 预览区域 -->
        <div class="preview-section">
          <div
            class="preview-toggle"
            @click="showPreview = !showPreview"
          >
            <IconWrapper
              class="preview-icon"
              :name="showPreview ? 'eye' : 'eyeOff'"
            />
            <!-- 折叠标题："预览效果" -->
            <span>{{ i18n.preview }}</span>
            <span
              class="toggle-arrow"
              :class="{ expanded: showPreview }"
            >▼</span>
          </div>
          <transition name="preview-expand">
            <div
              v-show="showPreview"
              class="preview-content"
              :style="previewStyle"
            >
              <!-- 预览示例："示例标题" + 三段示例文本 -->
              <h2>{{ i18n.previewSampleTitle }}</h2>
              <p>{{ i18n.previewSampleText1 }}</p>
              <p>{{ i18n.previewSampleText2 }}</p>
              <p>{{ i18n.previewSampleText3 }}</p>
            </div>
          </transition>
        </div>
      </template>

      <!-- 重置按钮 -->
      <div class="setting-row">
        <div class="setting-item">
          <!-- 按钮："恢复默认设置" -->
          <button
            class="reset-btn"
            @click="resetSettings"
          >
            <IconWrapper
              class="btn-icon"
              name="refresh"
            />
            {{ i18n.resetToDefault }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { IconKey } from "@/config/icons"
import type { Plugin } from "siyuan"
import {
  computed,
  nextTick,
  onMounted,
  ref,
  watch,
} from "vue"

import IconWrapper from "@/components/IconWrapper.vue"
import SiSwitch from "@/components/Switch.vue"
import {
  DEFAULT_DOCUMENT_FONT_SETTINGS,
  DocumentFontSettings,
} from "../types/storage"
import { getGeneralSettingsHost } from "../composables/useGeneralSettingsHost"
import SettingSlider from "./SettingSlider.vue"

interface Props {
  i18n?: Record<string, string>
  plugin?: Plugin
}

const props = withDefaults(defineProps<Props>(), {
  i18n: () => ({}),
  plugin: undefined,
})

/** 数值型设置字段（对应 SettingSlider 可绑定的键） */
type NumericFontKey = "letterSpacing" | "paragraphSpacing"

interface SliderField {
  key: NumericFontKey
  icon: IconKey
  labelKey: string
  min: number
  max: number
  step: number
  unit: string
  /** 有预设值时渲染快捷按钮组 */
  presets?: number[]
}

/** 滑块行元数据：新增数值设置项时在此单点登记 */
const SLIDER_FIELDS: SliderField[] = [
  { key: "letterSpacing", icon: "formatLetterSpacing", labelKey: "letterSpacing", min: 0, max: 5, step: 0.5, unit: "px" },
  { key: "paragraphSpacing", icon: "formatParagraph", labelKey: "paragraphSpacing", min: 0, max: 30, step: 2, unit: "px" },
]

const settings = ref<DocumentFontSettings>({ ...DEFAULT_DOCUMENT_FONT_SETTINGS })
const showPreview = ref(true)

/** 加载守卫：回填期间跳过提交 */
const isLoading = ref(false)

const previewStyle = computed(() => ({
  letterSpacing: `${settings.value.letterSpacing}px`,
}))

// 唯一变更出口：emit 交由 GeneralSettings 统一应用样式，本地仅负责持久化
watch(
  settings,
  (newSettings) => {
    if (isLoading.value) {
      return
    }
    getGeneralSettingsHost(props.plugin)?.updateModule("documentFont", newSettings)
  },
  { deep: true },
)

function resetSettings() {
  settings.value = { ...DEFAULT_DOCUMENT_FONT_SETTINGS }
}

async function loadSettings() {
  const host = getGeneralSettingsHost(props.plugin)
  if (!host) {
    return
  }

  isLoading.value = true
  try {
    settings.value = await host.getModule("documentFont")
  } catch (error) {
    console.error("加载文档字体设置失败:", error)
  } finally {
    // 等待 deep watch 消化回填赋值后再解除守卫
    await nextTick()
    isLoading.value = false
  }
}

onMounted(async () => {
  await loadSettings()
})
</script>

<style scoped lang="scss">
@use "../styles/DocumentFontSettings.scss";
</style>
