<template>
  <div class="plugin-app-main">
    <!-- 二维码对话框 -->
    <QRCodeDialog
      :visible="showQRCodeDialog"
      :content="qrcodeContent"
      :i18n="plugin.i18n"
      @update:visible="(v: boolean) => showQRCodeDialog = v"
      @close="showQRCodeDialog = false"
    />

    <!-- 谐音翻译对话框 -->
    <PronunciationDialog
      :visible="showPronunciationDialog"
      :content="pronunciationWord"
      :plugin="plugin"
      :i18n="plugin.i18n"
      @update:visible="(v: boolean) => showPronunciationDialog = v"
      @close="showPronunciationDialog = false"
    />

    <!-- 视频管理器 -->
    <VideoManager
      :visible="showVideoManager"
      @close="showVideoManager = false"
    />

    <!-- Everything搜索弹窗 -->
    <EverythingSearchDialog
      :visible="everythingSearchVisible"
      @update:visible="(v) => everythingSearchVisible = v"
    />

    <!-- 密码箱弹窗 -->
    <PasswordVaultDialog
      :visible="passwordVaultVisible"
      @update:visible="(v) => passwordVaultVisible = v"
      @close="hidePasswordVault"
    />

    <!-- 解密对话框 -->
    <DecryptDialog
      :visible="showDecryptDialog"
      :encrypted-text="pendingEncryptedText"
      :i18n="plugin.i18n"
      @update:visible="(v) => showDecryptDialog = v"
      @close="showDecryptDialog = false"
      @replace="handleDecryptReplace"
    />

    <!-- HTML展示弹窗 -->
    <HtmlViewerDialog
      :visible="htmlViewerVisible"
      @update:visible="(v) => htmlViewerVisible = v"
      @close="htmlViewerVisible = false"
    />

    <!-- Skills 管理弹窗（aiContentGenerator/skills 子模块） -->
    <SkillsManagerDialog
      :visible="skillsManagerVisible"
      :plugin="plugin"
      @update:visible="(v) => skillsManagerVisible = v"
      @close="hideSkillsManager"
    />

    <!-- 图片生成器（按功能开关挂载，关闭开关时不再常驻） -->
    <ImageCreationDialog
      v-if="imageCreationEnabled"
      :visible="imageCreationVisible"
      @update:visible="(v: boolean) => { imageCreationVisible = v; if (!v) hideImageCreation() }"
    />
  </div>
</template>

<script setup lang="ts">
import type PluginSample from "@/index"
import { showMessage } from "siyuan"
import {
  onMounted,
  onUnmounted,
  ref,
} from "vue"
import {
  everythingSearchVisible,
  getTextDiffManager,
  hideImageCreation,
  hidePasswordVault,
  hideSkillsManager,
  htmlViewerVisible,
  imageCreationVisible,
  openPasswordVaultWithText,
  openS3BackupNativeSyncCheck,
  passwordVaultVisible,
  showImageCreation,
  showPromptsModal,
  showWebsiteNavigation,
  skillsManagerVisible,
  toggleFlashcardDialog,
  toggleToolCollection,
} from "@/features"
import SkillsManagerDialog from "@/features/aiContentGenerator/skills/components/SkillsManagerDialog.vue"
import DecryptDialog from "@/features/encryption/components/DecryptDialog.vue"
import { getEncryptionInstance } from "@/features/encryption/index"
import EverythingSearchDialog from "@/features/everythingSearch/index.vue"
import {
  PronunciationDialog,
  QRCodeDialog,
} from "@/features/floatingToolbar"
import HtmlViewerDialog from "@/features/htmlViewer/index.vue"
import ImageCreationDialog from "@/features/imageCreation/index.vue"
import PasswordVaultDialog from "@/features/passwordVault/index.vue"
import VideoManager from "@/features/video/index.vue"
import { usePlugin } from "@/main"
import { CUSTOM_EVENTS } from "@/utils/eventBus"

const plugin = usePlugin() as PluginSample
const imageCreationEnabled = plugin.settings.enableImageCreation !== false
const showQRCodeDialog = ref(false)
const showVideoManager = ref(false)
const qrcodeContent = ref("")
const showPronunciationDialog = ref(false)
const pronunciationWord = ref("")
const showDecryptDialog = ref(false)
const pendingEncryptedText = ref("")

// 打开二维码对话框
const openQRCodeDialog = (content: string) => {
  qrcodeContent.value = content
  showQRCodeDialog.value = true
}

// 打开谐音翻译对话框
const openPronunciationDialog = (word: string) => {
  pronunciationWord.value = word
  showPronunciationDialog.value = true
}

// 打开解密对话框
const openDecryptDialogAction = (encryptedText: string) => {
  pendingEncryptedText.value = encryptedText
  showDecryptDialog.value = true
}

// 替换加密文本为解密后内容
const handleDecryptReplace = (decryptedText: string) => {
  const instance = getEncryptionInstance()
  if (instance) {
    instance.replaceCurrentText(decryptedText)
  }
}

// window 事件监听器注册表（onUnmounted 统一移除，防止插件重载后累积重复监听器）
const windowListeners: Array<{ type: string, listener: EventListener }> = []

/** 注册 window 监听器并登记到注册表 */
const addWindowListener = (type: string, listener: EventListener) => {
  window.addEventListener(type, listener)
  windowListeners.push({
    type,
    listener,
  })
}

onMounted(() => {
  window._sy_plugin_sample = {}
  window._sy_plugin_sample.openQRCodeDialog = openQRCodeDialog
  window._sy_plugin_sample.openPronunciationDialog = openPronunciationDialog

  // 监听打开二维码对话框事件
  addWindowListener("openQRCodeDialog", ((event: any) => {
    if (event.detail?.content) openQRCodeDialog(event.detail.content)
  }) as EventListener)

  // 监听打开谐音翻译对话框事件
  addWindowListener("openPronunciationDialog", ((event: any) => {
    if (event.detail?.content) openPronunciationDialog(event.detail.content)
  }) as EventListener)

  // 监听打开视频管理器事件
  addWindowListener("openVideoManager", () => {
    // 功能未启用时不创建实例，此时忽略打开请求，避免绕过功能开关
    if (!(plugin as any).__videoManager) return
    showVideoManager.value = true
  })

  // 监听打开图片生成事件（来自状态栏功能抽屉）
  addWindowListener("openImageCreation", () => {
    showImageCreation()
  })

  // 监听打开 AI 信息生成 Dock（来自超级面板卡片 action）；功能未启用时明确提示，避免点了没反应
  addWindowListener("openAIContentGenerator", () => {
    const instance = (plugin as any).__aiContentGenerator
    if (instance) {
      instance.open()
      return
    }
    const tip = plugin.i18n.msgDockNotEnabled
    if (tip) showMessage(tip, 3000, "info")
  })

  // 监听打开提权助手 Dock（来自状态栏功能列表）；功能未启用时明确提示，避免点了没反应
  addWindowListener("openElevationAssistant", () => {
    const instance = (plugin as any).__elevationAssistant
    if (instance) {
      instance.open()
      return
    }
    const tip = (plugin.i18n?.elevationAssistant as unknown as Record<string, string> | undefined)?.msgDockNotEnabled
    if (tip) showMessage(tip, 3000, "info")
  })

  // 监听打开Everything搜索事件
  addWindowListener("openEverythingSearch", () => {
    everythingSearchVisible.value = true
  })

  // 监听打开密码箱事件
  addWindowListener("openPasswordVault", () => {
    passwordVaultVisible.value = true
  })

  // 监听浮动工具栏"存密码"事件（携带选中文本）
  addWindowListener("openPasswordVaultAdd", ((event: any) => {
    if (event.detail?.content) {
      openPasswordVaultWithText(event.detail.content)
    }
  }) as EventListener)

  // 监听打开解密对话框事件
  addWindowListener("openDecryptDialog", ((event: any) => {
    if (event.detail?.encryptedText)
      openDecryptDialogAction(event.detail.encryptedText)
  }) as EventListener)

  // 监听打开排版助手事件
  addWindowListener("openFormatAssistant", () => {
    const pluginInstance = plugin as any
    if (pluginInstance.__formatAssistant) {
      pluginInstance.__formatAssistant.open()
    }
  })

  // 监听打开书签标记设置事件
  addWindowListener("openBookmarkMarker", () => {
    const pluginInstance = plugin as any
    if (pluginInstance.__bookmarkMarker) {
      pluginInstance.__bookmarkMarker.open()
    }
  })

  // 监听速记面板切换事件（来自状态栏按钮/功能抽屉）
  addWindowListener("toggleQuickNote", () => {
    const pluginInstance = plugin as any
    pluginInstance.__quickNote?.toggle()
  })

  // 监听速记弹窗一键恢复事件（来自状态栏恢复按钮，弹窗卡死时复位为居中展开态）
  addWindowListener("resetQuickNote", () => {
    const pluginInstance = plugin as any
    pluginInstance.__quickNote?.reset()
  })

  // 监听打开HTML展示事件（无参回调，与下方 openTextDiff 写法一致）
  addWindowListener("openHtmlViewer", (() => {
    htmlViewerVisible.value = true
  }) as EventListener)

  // 监听打开文本对比事件（来自超级面板 / 悬浮框）
  addWindowListener("openTextDiff", () => {
    getTextDiffManager()?.toggle()
  })

  // 监听打开单词阅读事件（来自悬浮框）
  addWindowListener("openFlashcardReading", () => {
    toggleFlashcardDialog()
  })

  // 监听打开提示词库事件（来自悬浮框）；功能关闭时不响应，避免开关被绕过
  addWindowListener(CUSTOM_EVENTS.OPEN_PROMPTS, () => {
    if (plugin.settings.enablePrompts === false) return
    void showPromptsModal(plugin)
  })

  // 监听浮框「检查同步」事件：打开 S3 备份面板并执行思源同步 S3 只读检查
  addWindowListener(CUSTOM_EVENTS.OPEN_S3_BACKUP_NATIVE_SYNC_CHECK, () => {
    openS3BackupNativeSyncCheck()
  })

  // 监听工具合集面板切换事件
  addWindowListener("toggleToolCollection", () => {
    toggleToolCollection()
  })

  // 监听网站导航切换事件（来自状态栏）
  addWindowListener("toggleWebsiteNavigation", () => {
    showWebsiteNavigation(plugin as any)
  })

  // 监听全局关系列表切换事件（来自超级面板 action）
  addWindowListener("toggleGlobalRelations", () => {
    const pluginInstance = plugin as any
    pluginInstance.__globalRelations?.toggle()
  })
})

// 卸载时移除全部 window 监听器（插件重载不残留）
onUnmounted(() => {
  for (const {
    type,
    listener,
  } of windowListeners) {
    window.removeEventListener(type, listener)
  }
  windowListeners.length = 0
})
</script>

<!-- 样式已分离至 src/styles/app.scss（强制规则：.vue 内只允许 @use） -->
<style lang="scss" scoped>
@use "./styles/app.scss";
</style>
