<!-- 排版面板 - Markdown 编辑器 + 微信排版预览（窄屏分段 / 宽屏分栏）+ 吸底导出操作栏 -->
<template>
  <div
    class="publish-panel"
    :class="`publish-panel--mode-${viewMode}`"
  >
    <!-- 顶部：编辑/预览切换（窄屏）+ 推广设置 + 一键排版 -->
    <div class="publish-toolbar">
      <div
        class="publish-mode-switch"
        role="group"
        :aria-label="props.i18n.modeSwitchAria"
      >
        <Button
          variant="ghost"
          size="xsmall"
          dense
          :aria-pressed="viewMode === 'edit'"
          @click="viewMode = 'edit'"
        >
          {{ props.i18n.edit }}
        </Button>
        <Button
          variant="ghost"
          size="xsmall"
          dense
          :aria-pressed="viewMode === 'preview'"
          @click="viewMode = 'preview'"
        >
          {{ props.i18n.preview }}
        </Button>
      </div>
      <div class="publish-toolbar__left">
        <Button
          variant="ghost"
          size="xsmall"
          dense
          :aria-pressed="promoteOpen"
          :title="props.i18n.promoteBtnTitle"
          @click="promoteOpen = !promoteOpen"
        >
          {{ props.i18n.promoteBtn }}
        </Button>
      </div>
      <div class="publish-toolbar__right">
        <Button
          variant="primary"
          size="xsmall"
          dense
          icon="themeColor"
          :disabled="!mdText || loading"
          :title="props.i18n.formatRuleTitle"
          @click="handleFormat"
        >
          {{ props.i18n.formatBtn }}
        </Button>
      </div>
    </div>

    <!-- 当前文档来源与编辑状态 -->
    <div
      v-if="docTitle || isDirty"
      class="publish-source"
    >
      <span
        class="publish-source__title"
        :title="docTitle || props.i18n.publishLocalDraft"
      >{{ docTitle || props.i18n.publishLocalDraft }}</span>
      <Tag
        v-if="isDirty"
        size="xsmall"
        variant="warning"
      >
        {{ props.i18n.publishDraftDirty }}
      </Tag>
    </div>

    <!-- 加载/读取失败：读取失败时编辑区不保留上一份文档内容 -->
    <Message
      v-if="loading"
      class="publish-tip"
      severity="info"
    >
      {{ props.i18n.publishLoading }}
    </Message>
    <Message
      v-else-if="loadError"
      class="publish-tip"
      severity="error"
    >
      {{ loadError }}
    </Message>

    <!-- 流程提示（可关闭，点击 × 后不再显示） -->
    <Message
      v-if="showTip"
      class="publish-tip"
      severity="info"
      closable
      :close-label="props.i18n.formatTipClose"
      @close="showTip = false"
    >
      {{ props.i18n.formatTipPre }}<strong>{{ props.i18n.formatTipPublishBtn }}</strong>{{ props.i18n.formatTipPost }}
    </Message>

    <!-- 推广文案设置 -->
    <div
      v-if="promoteOpen"
      class="promote-settings"
    >
      <Checkbox
        v-model="promoteConfig.enabled"
        binary
        :label="props.i18n.promoteToggle"
      />
      <Textarea
        v-model="promoteConfig.text"
        size="small"
        :rows="2"
        :placeholder="props.i18n.promoteTextPlaceholder"
      />
      <p class="promote-settings__hint">
        {{ props.i18n.promoteHint }}
      </p>
    </div>

    <!-- 编辑 / 预览：窄屏按模式单栏显示，宽屏（≥520px）并排 -->
    <div class="publish-body">
      <div class="publish-pane publish-editor">
        <MarkdownEditor
          v-model="mdText"
          :placeholder="placeholderText"
          :disabled="loading"
          :i18n="props.i18n"
        />
      </div>
      <div class="publish-divider" />
      <div class="publish-pane publish-preview">
        <PreviewPane
          :html="renderedHtml"
          :i18n="props.i18n"
        />
      </div>
    </div>

    <!-- 吸底操作栏：字数 + 复制/下载/发布 -->
    <div class="publish-actions">
      <span class="publish-actions__meta">{{ props.i18n.statusWordCount }} {{ wordCount }}</span>
      <div class="publish-actions__group">
        <Button
          variant="ghost"
          size="xsmall"
          dense
          icon="copy"
          :disabled="!renderedHtml || loading"
          :title="props.i18n.copyHtmlTitle"
          @click="copyHtml"
        >
          {{ props.i18n.copyHtml }}
        </Button>
        <Button
          variant="ghost"
          size="xsmall"
          dense
          icon="copy"
          :disabled="!mdText || loading"
          :title="props.i18n.copyMdTitle"
          @click="copyMarkdown"
        >
          {{ props.i18n.copyMd }}
        </Button>
        <Button
          variant="ghost"
          size="xsmall"
          dense
          icon="download"
          :disabled="!renderedHtml || loading"
          :title="props.i18n.downloadTitle"
          @click="downloadHtml"
        >
          {{ props.i18n.download }}
        </Button>
        <Button
          variant="success"
          size="xsmall"
          dense
          icon="openInNew"
          :disabled="!mdText || loading"
          :title="props.i18n.publishTitle"
          @click="publishToDoocs"
        >
          {{ props.i18n.publish }}
        </Button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { Plugin } from "siyuan"
import { ref } from "vue"
import Button from "@/components/Button.vue"
import Checkbox from "@/components/Checkbox.vue"
import Message from "@/components/Message.vue"
import Tag from "@/components/Tag.vue"
import Textarea from "@/components/Textarea.vue"
import type { DocI18n } from "../../types/index"
import { usePublishEditor } from "../../composables/usePublishEditor"
import MarkdownEditor from "./MarkdownEditor.vue"
import PreviewPane from "./PreviewPane.vue"

interface Props {
  plugin: Plugin
  docId?: string
  /** docAnalysis 分片 i18n（提供发布操作提示文案） */
  i18n: DocI18n
}

const props = defineProps<Props>()

/** 窄屏视图模式（宽屏由 CSS 强制并排，本状态不生效） */
type ViewMode = "edit" | "preview"

const viewMode = ref<ViewMode>("edit")

/** 提示横幅可见性（会话内） */
const showTip = ref(true)

/** 编辑/渲染/导出逻辑（文档内容、防抖渲染、推广配置持久化） */
const {
  mdText,
  docTitle,
  loading,
  loadError,
  isDirty,
  renderedHtml,
  wordCount,
  placeholderText,
  promoteOpen,
  promoteConfig,
  handleFormat,
  copyHtml,
  copyMarkdown,
  downloadHtml,
  publishToDoocs,
} = usePublishEditor({
  plugin: props.plugin,
  getDocId: () => props.docId,
  i18n: props.i18n,
})
</script>

<style lang="scss" scoped>
@use "../../styles/PublishPanel.scss";
</style>
