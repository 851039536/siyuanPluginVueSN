<!-- 文档属性对话框 - 属性查看 + 平台发布状态标记 + 前往发布 -->
<template>
  <Dialog
    :visible="visible"
    header="文档属性"
    size="medium"
    close-label="关闭文档属性"
    dismissable-mask
    @update:visible="handleVisibleChange"
  >
    <!-- 标题栏：标题 + 文档名 -->
    <template #header="{ class: titleClass, headerId }">
      <span
        :id="headerId"
        :class="[titleClass, 'attrs-title']"
      >
        文档属性
        <span
          v-if="attrs"
          class="attrs-doc-title"
        >{{ attrs.title || docId }}</span>
      </span>
    </template>

    <div class="attrs-body">
      <div
        v-if="loading"
        class="attrs-state"
      >
        <Icon
          icon="mdi:loading"
          :size="28"
          class="attrs-state__loading"
        />
        <span>加载属性中...</span>
      </div>

      <Message
        v-else-if="error"
        severity="error"
      >
        {{ error }}
      </Message>

      <template v-else-if="attrs">
        <!-- 平台发布状态 -->
        <section class="publish-status-section">
          <div class="section-title">
            <Icon
              icon="mdi:cloud-check-outline"
              :size="12"
            />
            平台发布状态
          </div>
          <PlatformStatusList
            :platforms="platforms"
            :marking-platform="markingPlatform"
            :publish-go-loading="publishGoLoading"
            @toggle="handlePlatformClick"
            @format="handlePublishFormat"
            @go="handlePublishGo"
          />
        </section>

        <!-- 属性表格 -->
        <AttrsTable
          :items="displayItems"
          :doc-id="docId"
        />
      </template>
    </div>

    <!-- 底部操作：复制 MD / 复制全部 / doocs / 关闭 -->
    <template #footer>
      <Button
        variant="primary"
        size="xsmall"
        dense
        icon="copy"
        :loading="mdCopyLoading"
        @click="copyMdContent"
      >
        {{ mdCopyLoading ? "获取中..." : "复制 MD" }}
      </Button>
      <span class="attrs-footer-spacer" />
      <Button
        variant="ghost"
        size="xsmall"
        dense
        icon="copy"
        @click="copyAllAttrs"
      >
        复制全部
      </Button>
      <Button
        variant="ghost"
        size="xsmall"
        dense
        icon="openInNew"
        :loading="doocsLoading"
        title="复制 Markdown 内容后跳转到 md.doocs.org"
        @click="goToDoocs"
      >
        doocs.org
      </Button>
      <Button
        variant="ghost"
        size="xsmall"
        dense
        @click="emit('close')"
      >
        关闭
      </Button>
    </template>
  </Dialog>
</template>

<script setup lang="ts">
import { Icon } from "@iconify/vue"
import { showMessage } from "siyuan"
import {
  computed,
  ref,
} from "vue"
import {
  setBlockAttrs,
} from "@/api"
import Button from "@/components/Button.vue"
import Dialog from "@/components/Dialog.vue"
import Message from "@/components/Message.vue"
import { copyToClipboard } from "@/utils/domUtils"
import { PLATFORM_META } from "../../composables/platformMeta"
import type { DocI18n, PlatformStatusItem } from "../../types/index"
import { buildAttrDisplayItems } from "../../utils/attrsDisplay"
import {
  getPlatformIdFromAttrKey,
  getPublishedPlatformIdsFromAttrs,
} from "../../utils/platformPublish"
import { copyDocForPublish, openExternalPublish } from "../../utils/publishActions"
import AttrsTable from "./AttrsTable.vue"
import PlatformStatusList from "./PlatformStatusList.vue"

interface Props {
  visible: boolean
  docId: string
  attrs: Record<string, string> | null
  loading: boolean
  error: string
  /** docAnalysis 分片 i18n（提供发布操作提示文案） */
  i18n: DocI18n
}

const props = defineProps<Props>()

const emit = defineEmits<{
  (e: "close"): void
  (e: "refresh"): void
  (e: "publish", docId: string): void
}>()

/** Dialog 关闭请求（右上角 × / Esc / 遮罩）统一上报 close */
function handleVisibleChange(value: boolean) {
  if (!value) emit("close")
}

const docTitle = computed(() => props.attrs?.title || "")

const markingPlatform = ref<string | null>(null)
const mdCopyLoading = ref(false)
const publishGoLoading = ref<string | null>(null)
const doocsLoading = ref(false)

/** 属性表格展示项 */
const displayItems = computed(() => buildAttrDisplayItems(props.attrs))

/** 平台发布状态行 */
const platforms = computed<PlatformStatusItem[]>(() => {
  const publishedIds = getPublishedPlatformIdsFromAttrs(props.attrs, PLATFORM_META.value)

  return PLATFORM_META.value.map((config) => ({
    id: config.id,
    name: config.name,
    published: publishedIds.has(config.id),
    url: config.url,
  }))
})

/** 排版发布：打开发布页 */
function handlePublishFormat() {
  emit("publish", props.docId)
}

/** 前往发布：先复制标题+Markdown 内容到剪贴板，再打开平台 URL（类似 SyncCaster） */
async function handlePublishGo(platform: PlatformStatusItem) {
  if (publishGoLoading.value) return
  publishGoLoading.value = platform.id
  const ok = await copyDocForPublish(props.docId, docTitle.value, props.i18n)
  if (ok) openExternalPublish(platform.url, platform.name, props.i18n)
  publishGoLoading.value = null
}

async function copyMdContent() {
  if (mdCopyLoading.value) return
  mdCopyLoading.value = true
  const ok = await copyDocForPublish(props.docId, docTitle.value, props.i18n)
  if (ok) showMessage(props.i18n.publishCopied, 2000, "info")
  mdCopyLoading.value = false
}

async function handlePlatformClick(platform: PlatformStatusItem) {
  await togglePublished(platform, !platform.published)
}

/** 标记/取消标记平台发布状态（共用「查找 config → confirm → 写入属性 → 刷新」流程） */
async function togglePublished(platform: PlatformStatusItem, publish: boolean) {
  if (!props.attrs || markingPlatform.value) return

  const config = PLATFORM_META.value.find((p) => p.id === platform.id)
  if (!config) return

  const docLabel = docTitle.value || props.docId
  const message = publish
    ? `确认将「${docLabel}」标记为已在 ${config.name} 发布？`
    : `确认取消「${docLabel}」在 ${config.name} 的发布状态？`
  // eslint-disable-next-line no-alert
  if (!confirm(message)) return

  markingPlatform.value = platform.id

  try {
    // 查找已有的匹配 YAML key
    const yamlKeys = Object.keys(props.attrs).filter((k) => k.endsWith("-yaml"))
    const matchKey = yamlKeys.find((k) => getPlatformIdFromAttrKey(k, PLATFORM_META.value) === platform.id)

    if (publish) {
      const attrKey = matchKey || `custom-${config.matchers[0]}-yaml`
      await setBlockAttrs(props.docId, { [attrKey]: buildYamlTemplate() })
    }
    else if (matchKey) {
      await setBlockAttrs(props.docId, { [matchKey]: null })
    }
    emit("refresh")
  }
  catch (e) {
    console.error("标记发布状态失败:", e)
    showMessage(props.i18n.publishMarkFailed, 3000, "error")
  }
  finally {
    markingPlatform.value = null
  }
}

function buildYamlTemplate(): string {
  if (!props.attrs) return ""

  const lines: string[] = [
    "---",
    `created: '${props.attrs.created || ""}'`,
    `updated: '${props.attrs.updated || ""}'`,
    `title: ${props.attrs.title || ""}`,
    `permalink: siyuan://blocks/${props.docId}`,
    `desc: ${props.attrs.alias || props.attrs.memo || props.attrs.title || ""}`,
  ]

  if (props.attrs.tags) {
    const tagList = props.attrs.tags.split(",").filter(Boolean)
    if (tagList.length > 0) {
      lines.push("tags:")
      tagList.forEach((t) => { lines.push(`  - ${t.trim()}`) })
    }
  }

  if (props.attrs.bookmark && props.attrs.bookmark !== "无") {
    lines.push("categories:")
    lines.push(`  - ${props.attrs.bookmark}`)
  }
  else {
    lines.push("categories: []")
  }

  lines.push("---")
  return lines.join("\n")
}

async function copyAllAttrs() {
  if (!props.attrs) return
  const text = Object.entries(props.attrs)
    .map(([k, v]) => {
      // 多行值（如 YAML）以冒号换行 + 两空格缩进拼接，保持可读性
      if (v.includes("\n")) {
        const indented = v.split("\n").map((line) => `  ${line}`).join("\n")
        return `${k}:\n${indented}`
      }
      return `${k}: ${v}`
    })
    .join("\n")
  await copyToClipboard(text)
}

async function goToDoocs() {
  if (doocsLoading.value) return
  doocsLoading.value = true
  try {
    const ok = await copyDocForPublish(props.docId, docTitle.value, props.i18n)
    if (ok) openExternalPublish("https://md.doocs.org/", "md.doocs.org", props.i18n, 400)
  }
  finally {
    doocsLoading.value = false
  }
}
</script>

<style lang="scss" scoped>
@use "../../styles/AttrsPanel.scss";
</style>
