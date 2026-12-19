<!-- 代码块样式增强设置面板：风格选择 + 背景/边框/阴影/字体/颜色/折叠等高级配置 -->
<template>
  <div class="codeblock-settings">
    <div class="settings-container">
      <!-- 启用代码块样式增强 -->
      <div class="setting-row">
        <div class="setting-item">
          <!-- 标签："启用代码块样式增强" -->
          <SettingLabel
            icon="codeBlockEnable"
            :text="i18n.enableCodeBlockStyle"
          />
          <!-- 开关 + 状态描述："已启用"/"已禁用" -->
          <div class="toggle-container">
            <Switch
              v-model="settings.enabled"
              size="small"
            />
            <span class="toggle-description">
              {{ settings.enabled ? i18n.enabled : i18n.disabled }}
            </span>
          </div>
        </div>
      </div>

      <!-- 代码块风格选择（不受增强开关控制，风格始终生效） -->
      <div class="setting-row">
        <div class="setting-item">
          <!-- 标签："代码块风格" -->
          <SettingLabel
            icon="codeBlockStyle"
            :text="i18n.codeBlockStyle"
          />
          <!-- 风格卡片选择器 -->
          <div class="style-cards">
            <div
              v-for="item in CODEBLOCK_STYLE_META"
              :key="item.style"
              class="style-card"
              :class="{ active: settings.style === item.style }"
              @click="settings.style = item.style"
            >
              <div class="style-card-icon">
                <IconWrapper
                  :name="item.iconKey"
                  :size="22"
                />
              </div>
              <!-- 风格名称：“默认风格 / GitHub 风格 / Mac 风格” -->
              <div class="style-card-name">
                {{ i18n[item.nameKey] }}
              </div>
              <!-- 风格描述 -->
              <div class="style-card-desc">
                {{ i18n[item.descKey] }}
              </div>
              <!-- 选中标记 -->
              <div
                v-if="settings.style === item.style"
                class="style-card-check"
              >
                <IconWrapper
                  name="check"
                  :size="10"
                />
              </div>
            </div>
          </div>
        </div>
      </div>
      <!-- 高级设置 -->
      <div
        v-if="settings.enabled"
        class="advanced-settings"
      >
        <!-- 区块标题："高级设置" -->
        <div class="setting-header">
          <span class="label-icon">
            <IconWrapper
              name="codeBlockAdvanced"
              :size="14"
            />
          </span>
          <span>{{ i18n.advancedSettings }}</span>
        </div>

        <!-- 背景色 -->
        <div class="setting-item">
          <!-- 标签："背景色" + 当前透明度百分比 -->
          <SettingLabel
            icon="codeBlockBackground"
            :text="i18n.codeBlockBackground"
            :value="formatPercent(settings.backgroundColorOpacity)"
          />
          <ColorField
            v-model="settings.backgroundColor"
            :placeholder="i18n.colorPlaceholder"
          />
          <!-- 背景透明度滑块 -->
          <SettingSlider
            v-model="settings.backgroundColorOpacity"
            :min="0.1"
            :max="1"
            :step="0.05"
            :button-step="0.1"
            :format-value="formatPercent"
          />
        </div>

        <!-- 边框设置 -->
        <div class="setting-item">
          <!-- 标签："边框设置" -->
          <SettingLabel
            icon="codeBlockBorder"
            :text="i18n.codeBlockBorder"
          />
          <div class="border-settings">
            <!-- 边框颜色 -->
            <div class="border-row">
              <label>{{ i18n.borderColor }}</label>
              <ColorField v-model="settings.borderColor" />
            </div>
            <!-- 边框宽度 -->
            <div class="border-row">
              <label>{{ i18n.borderWidth }}</label>
              <SettingSlider
                v-model="settings.borderWidth"
                :min="0"
                :max="5"
                :step="0.5"
                :format-value="formatPx"
              />
            </div>
            <!-- 圆角 -->
            <div class="border-row">
              <label>{{ i18n.borderRadius }}</label>
              <SettingSlider
                v-model="settings.borderRadius"
                :min="0"
                :max="20"
                :step="1"
                :format-value="formatPx"
              />
            </div>
          </div>
        </div>

        <!-- 阴影 -->
        <div class="setting-item">
          <!-- 标签："阴影" -->
          <SettingLabel
            icon="codeBlockShadow"
            :text="i18n.codeBlockShadow"
          />
          <div class="shadow-options">
            <button
              v-for="shadow in shadowOptions"
              :key="shadow.value"
              class="shadow-btn"
              :class="{ active: settings.boxShadow === shadow.value }"
              @click="settings.boxShadow = shadow.value"
            >
              {{ shadow.label }}
            </button>
          </div>
        </div>

        <!-- 代码字体设置 -->
        <div class="setting-item">
          <!-- 标签："代码字体" -->
          <SettingLabel
            icon="codeBlockFont"
            :text="i18n.codeFontSettings"
          />
          <div class="font-settings">
            <!-- 字体族 -->
            <div class="font-row">
              <label>{{ i18n.fontFamily }}</label>
              <div class="input-group">
                <input
                  v-model="settings.codeFontFamily"
                  type="text"
                  class="text-input font-input"
                  :placeholder="i18n.fontFamilyPlaceholder"
                />
                <!-- 字体下拉：共享 Select（纯受控 ⇒ 显式回写 presetCodeFont） -->
                <Select
                  class="font-select-field"
                  :model-value="presetCodeFont"
                  :options="fontSelectOptions"
                  size="xsmall"
                  :aria-label="i18n.selectFont"
                  @update:model-value="onFontSelectChange"
                />
              </div>
            </div>
            <!-- 内置字体提示：选中内置字体时显示（已随插件分发，无需系统安装） -->
            <BuiltinFontHint
              :font-family="settings.codeFontFamily"
              :i18n="i18n"
            />
            <!-- 字体大小 -->
            <div class="font-row">
              <label>{{ i18n.fontSize }}</label>
              <SettingSlider
                v-model="settings.codeFontSize"
                :min="10"
                :max="20"
                :step="1"
                :format-value="formatPx"
              />
            </div>
            <!-- 行高 -->
            <div class="font-row">
              <label>{{ i18n.lineHeight }}</label>
              <SettingSlider
                v-model="settings.codeLineHeight"
                :min="1.2"
                :max="2.0"
                :step="0.1"
              />
            </div>
          </div>
        </div>

        <!-- 语法着色由思源代码块主题控制，插件只保留边框、背景、阴影等扩展。 -->
      </div>

      <!-- 代码块折叠设置（不受增强开关控制，折叠始终生效） -->
      <div class="setting-row">
        <div class="setting-item">
          <!-- 标签："代码块折叠" -->
          <SettingLabel
            icon="codeBlockCollapse"
            :text="i18n.codeBlockCollapse"
          />
          <!-- 折叠开关 + 状态描述："已启用"/"已禁用" -->
          <div class="toggle-container">
            <Switch
              v-model="settings.enableCollapse"
              size="small"
            />
            <span class="toggle-description">
              {{ settings.enableCollapse ? i18n.enabled : i18n.disabled }}
            </span>
          </div>
        </div>
      </div>
      <!-- 折叠高度设置 -->
      <div
        v-if="settings.enableCollapse"
        class="setting-row"
      >
        <div class="setting-item">
          <!-- 标签："折叠高度" + 当前值 -->
          <SettingLabel
            icon="codeBlockHeight"
            :text="i18n.collapseHeight"
            :value="formatPx(settings.collapseHeight)"
          />
          <SettingSlider
            v-model="settings.collapseHeight"
            :min="200"
            :max="800"
            :step="50"
            :show-value="false"
          />
          <!-- 区间刻度标签 -->
          <div class="slider-labels">
            <span>200px</span>
            <span>800px</span>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { Plugin } from "siyuan"
import type { CodeBlockSettings } from "@/features/generalSettings/types/storage"
import {
  computed,
  onMounted,
  ref,
  watch,
} from "vue"
import ColorField from "@/components/ColorField.vue"
import IconWrapper from "@/components/IconWrapper.vue"
import Select from "@/components/Select.vue"
import Switch from "@/components/Switch.vue"
import {
  DEFAULT_CODEBLOCK_SETTINGS,
} from "@/features/generalSettings/types/storage"
import { getGeneralSettingsHost } from "../composables/useGeneralSettingsHost"
import {
  BUILTIN_FONTS,
  CODEBLOCK_STYLE_META,
} from "../utils/styles"
import BuiltinFontHint from "./BuiltinFontHint.vue"
import SettingLabel from "./SettingLabel.vue"
import SettingSlider from "./SettingSlider.vue"

// ── Props ──
interface Props {
  i18n?: Record<string, string>
  plugin?: Plugin | null
}

const props = withDefaults(defineProps<Props>(), {
  i18n: () => ({}),
  plugin: null,
})

// ── 常量 ──
/** 代码字体预设（内置字体条目由 BUILTIN_FONTS 单一来源派生，随插件分发无需系统安装） */
const presetFonts = [
  {
    value: "Consolas",
    label: "Consolas",
  },
  {
    value: "Courier New",
    label: "Courier New",
  },
  {
    value: "JetBrains Mono",
    label: "JetBrains Mono",
  },
  {
    value: "Cascadia Code",
    label: "Cascadia Code",
  },
  {
    value: "Hack",
    label: "Hack",
  },
  // 内置字体：随插件分发，未在系统安装也能使用
  ...BUILTIN_FONTS.map((font) => ({
    value: font.fontFamily,
    label: font.label,
  })),
] as const

// ── 状态 ──
const settings = ref<CodeBlockSettings>({ ...DEFAULT_CODEBLOCK_SETTINGS })

/** 预设字体下拉：命中预设时回显当前字体，手输非预设字体时自动复位为占位项 */
const presetCodeFont = computed({
  get: () => {
    const family = settings.value.codeFontFamily
    return presetFonts.some((f) => f.value === family) ? family : ""
  },
  set: (v: string) => {
    if (v) {
      settings.value.codeFontFamily = v
    }
  },
})

/** 字体选项：占位项（空串）+ 预设列表（与原生 option 结构等价） */
const fontSelectOptions = computed(() => [
  {
    value: "",
    label: props.i18n.selectFont,
  },
  ...presetFonts.map((f) => ({
    value: f.value,
    label: f.label,
  })),
])

/** 选中预设字体：空值（占位项）不覆盖手输字体，交由 computed setter 的既有语义处理 */
function onFontSelectChange(value: string | number | boolean | null) {
  presetCodeFont.value = value === null ? "" : String(value)
}

// ── 值格式化 ──
const formatPx = (v: number) => `${v}px`
const formatPercent = (v: number) => `${Math.round(v * 100)}%`

const shadowOptions = computed(() => [
  {
    label: props.i18n.noneShadow,
    value: "none",
  },
  {
    label: props.i18n.lightShadow,
    value: "0 2px 8px rgba(0, 0, 0, 0.1)",
  },
  {
    label: props.i18n.mediumShadow,
    value: "0 4px 12px rgba(0, 0, 0, 0.15)",
  },
  {
    label: props.i18n.heavyShadow,
    value: "0 8px 24px rgba(0, 0, 0, 0.2)",
  },
])

// ── Watch ──
/** 加载赋值触发的首次 watch 跳过标记，避免刚加载的数据被原样回写 */
let skipWatchOnce = false

// 面板只提交草稿；归一化、应用、保存与防抖统一由 GeneralSettings 负责。
watch(
  settings,
  (newSettings) => {
    if (skipWatchOnce) {
      skipWatchOnce = false
      return
    }
    getGeneralSettingsHost(props.plugin)?.updateModule("codeblock", newSettings)
  },
  { deep: true },
)

// ── 加载保存的设置 ──
async function loadSettings() {
  // 无插件实例 / 加载失败时保持初始默认值，不重新赋值，避免触发 watch 把默认值回写存储
  const host = getGeneralSettingsHost(props.plugin)
  if (!host) {
    console.warn("插件实例不可用，使用默认设置")
    return
  }

  try {
    const loadedSettings = await host.getModule("codeblock")
    skipWatchOnce = true
    settings.value = {
      ...DEFAULT_CODEBLOCK_SETTINGS,
      ...loadedSettings,
    }
  } catch (error) {
    console.error("加载设置失败:", error)
  }
}

// ── 初始化 ──
onMounted(async () => {
  await loadSettings()
})
</script>

<style scoped lang="scss">
@use "../styles/CodeBlockSettings.scss";
</style>
