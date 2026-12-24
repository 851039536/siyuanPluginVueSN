<!--
  极简浏览器 — 主面板：工具栏 + 网页 iframe + 收藏侧栏 + 设置弹窗 + 收藏命名/改名弹窗
-->
<template>
  <div class="mb-panel">
    <Toolbar
      :i18n="i18n"
      @toggle-sidebar="showSidebar = !showSidebar"
      @open-settings="showSettings = true"
      @toggle-favorite="handleToggleFavorite"
      @open-external="handleOpenExternal"
      @toggle-floating="handleToggleFloating"
      @invalid-url="handleInvalidUrl"
    />

    <div class="mb-body">
      <FavoritesSidebar
        v-if="showSidebar"
        :i18n="i18n"
        @navigate="handleNavigate"
        @edit-name="openEditName"
        @delete-entry="handleDeleteEntry"
      />

      <div class="mb-content">
        <!-- 起始页：未导航且无主页时展示提示 -->
        <div
          v-if="!currentUrl"
          class="mb-start"
        >
          <IconWrapper
            name="minimalBrowser"
            :size="48"
          />
          <!-- 起始提示："输入网址开始浏览" -->
          <p class="mb-start-text">{{ i18n.noHomeConfigured }}</p>
        </div>

        <!-- 网页视图 -->
        <iframe
          v-show="currentUrl"
          ref="frameEl"
          class="mb-frame"
          referrerpolicy="no-referrer"
          allow="fullscreen"
          allowfullscreen
          @load="handleFrameLoad"
        ></iframe>

        <!-- 拖拽缩放置顶遮罩：拖动期间拦截指针事件，防止 iframe 吞掉拖拽 -->
        <div
          v-if="sidebarResizing"
          class="mb-resize-overlay"
        />
      </div>
    </div>

    <!-- 设置弹窗（组件内 Teleport + 共享 Dialog） -->
    <SettingsDialog
      v-if="showSettings"
      :i18n="i18n"
      @close="showSettings = false"
      @saved="handleSettingsSaved"
      @save-failed="handleSettingsSaveFailed"
    />

    <!-- 收藏命名 / 改名弹窗：遮罩 / 标题栏 / 关闭 / ESC / 焦点由共享 Dialog 承担 -->
    <Teleport to="body">
      <Dialog
        class="mb-favorite-dialog"
        :visible="showFavoriteDialog"
        size="small"
        :close-label="closeLabel"
        dismissable-mask
        @update:visible="onFavoriteDialogVisible"
      >
        <template #header="{ headerId }">
          <!-- 弹窗标题：收藏当前页 / 编辑名称 -->
          <DialogHeading
            :title="editingEntryId ? i18n.editName : i18n.saveFavoriteTitle"
            :title-id="headerId"
          >
            <template #icon>
              <Icon
                icon="mdi:bookmark-outline"
                height="14"
              />
            </template>
          </DialogHeading>
        </template>

        <div class="mb-dialog-body">
          <label class="mb-dialog-label">
            <!-- 字段名："名称" -->
            {{ i18n.favoriteName }}
          </label>
          <input
            v-model="favoriteNameInput"
            class="mb-dialog-input"
            type="text"
            :placeholder="i18n.favoriteNamePlaceholder"
            @keydown.enter="handleSaveFavorite"
          >
        </div>

        <template #footer>
          <Button
            variant="ghost"
            size="small"
            @click="closeFavoriteDialog"
          >
            <!-- 按钮："取消" -->
            {{ i18n.cancel }}
          </Button>
          <Button
            variant="primary"
            size="small"
            @click="handleSaveFavorite"
          >
            <!-- 按钮："保存" -->
            {{ i18n.save }}
          </Button>
        </template>
      </Dialog>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import type { Plugin } from "siyuan"
import { showMessage } from "siyuan"
import type { WebsiteEntry } from "@/utils/sharedStorage/websiteStorage"
import { Icon } from "@iconify/vue"
import {
  computed,
  onMounted,
  ref,
  watch,
} from "vue"
import Dialog from "@/components/Dialog.vue"
import DialogHeading from "@/components/DialogHeading.vue"
import IconWrapper from "@/components/IconWrapper.vue"
import { getElectronModules } from "@/utils/nodeModules"
import {
  reportOperation,
  runLoggedOperation,
} from "@/utils/operationLog"
import FavoritesSidebar from "./components/FavoritesSidebar.vue"
import SettingsDialog from "./components/SettingsDialog.vue"
import Toolbar from "./components/Toolbar.vue"
import {
  addFavorite,
  currentUrl,
  entries,
  frameRef,
  hostnameOf,
  isFavorite,
  loadBrowserSettings,
  loadFavorites,
  navigate,
  removeFavorite,
  renameFavorite,
  resolveHomeUrl,
  safeUrlLabel,
  sidebarResizing,
  useBrowserState,
} from "./composables/useBrowserState"
import type { I18n } from "./types"

interface Props {
  i18n: I18n
  plugin: Plugin
}

const props = defineProps<Props>()

/**
 * 取 i18n 文案；`I18n` 各字段均为可选（宿主未注入时整表为空对象），
 * 故此处收窄为 string，缺失时回退到键名本身，避免把 undefined 传给 showMessage。
 */
function msg(key: keyof I18n): string {
  return props.i18n[key] ?? String(key)
}

useBrowserState(props.plugin)

const showSidebar = ref(true)
const showSettings = ref(false)
const showFavoriteDialog = ref(false)
const favoriteNameInput = ref("")
/** 关闭按钮无障碍名称：复用既有 i18n 的「取消」，缺失时回退中文 */
const closeLabel = computed(() => props.i18n.cancel || "关闭")
/** 非空表示「改名」模式（值为条目 id），空表示「收藏」模式 */
const editingEntryId = ref<string | null>(null)
const frameEl = ref<HTMLIFrameElement | null>(null)
// iframe onload 时同步共享 frameRef（导航函数依赖）
watch(frameEl, (el) => {
  frameRef.value = el
}, { immediate: true })

onMounted(async () => {
  await Promise.all([loadFavorites(), loadBrowserSettings()])
  // 已配置主页时启动即加载，否则停留在收藏列表起始页
  const home = resolveHomeUrl()
  if (home) {
    navigate(home)
  }
})

// ==================== 导航 ====================

const handleNavigate = (url: string) => {
  if (!navigate(url, msg("logNavigate"))) {
    showMessage(msg("invalidUrl"), 3000, "error")
  }
}

const handleInvalidUrl = () => {
  showMessage(msg("invalidUrl"), 3000, "error")
}

const handleFrameLoad = () => {
  // 跨域页面无法读 title，以 hostname 兜底显示在收藏命名框中
  if (!favoriteNameInput.value) {
    favoriteNameInput.value = hostnameOf(currentUrl.value)
  }
}

// ==================== 收藏 ====================

const handleToggleFavorite = () => {
  if (!currentUrl.value) return
  const existing = isFavorite(currentUrl.value)
  if (existing) {
    const startedAt = Date.now()
    const spec = {
      module: "minimalBrowser" as const,
      action: "favorite.remove",
      title: msg("logFavoriteRemove"),
      target: existing.name,
    }
    removeFavorite(existing.id).then((ok) => {
      if (ok) {
        reportOperation(spec, { outcome: "success", durationMs: Date.now() - startedAt })
        showMessage(msg("favoriteRemoved"), 2000, "info")
      }
    }).catch(() => {
      reportOperation(spec, {
        outcome: "failed",
        error: msg("saveFailed"),
        durationMs: Date.now() - startedAt,
      })
      showMessage(msg("saveFailed"), 3000, "error")
    })
    return
  }
  // 新建收藏：预填名称（iframe 标题取不到时用 hostname）
  editingEntryId.value = null
  favoriteNameInput.value = hostnameOf(currentUrl.value)
  showFavoriteDialog.value = true
}

const openEditName = (entry: WebsiteEntry) => {
  editingEntryId.value = entry.id
  favoriteNameInput.value = entry.name
  showFavoriteDialog.value = true
}

const closeFavoriteDialog = () => {
  showFavoriteDialog.value = false
  editingEntryId.value = null
}

/** 共享 Dialog 的关闭请求（关闭按钮 / Esc / 遮罩）统一走 closeFavoriteDialog */
const onFavoriteDialogVisible = (visible: boolean) => {
  if (!visible) closeFavoriteDialog()
}

const handleSaveFavorite = async () => {
  const editing = editingEntryId.value
  const startedAt = Date.now()
  const targetName = favoriteNameInput.value.trim()
  const editingEntry = editing ? entries.value.find((e) => e.id === editing) : undefined
  const spec = editing
    ? {
      module: "minimalBrowser" as const,
      action: "favorite.rename",
      title: msg("logFavoriteRename"),
      target: editingEntry?.name || targetName,
    }
    : {
      module: "minimalBrowser" as const,
      action: "favorite.add",
      title: msg("logFavoriteAdd"),
      target: targetName || hostnameOf(currentUrl.value),
    }
  try {
    if (editing) {
      // 改名模式
      const ok = await renameFavorite(editing, favoriteNameInput.value)
      if (ok) {
        reportOperation(spec, { outcome: "success", durationMs: Date.now() - startedAt })
        closeFavoriteDialog()
        showMessage(msg("saveSuccess"), 2000, "info")
      }
      return
    }
    const url = currentUrl.value
    if (!url) return
    await addFavorite(favoriteNameInput.value, url)
    reportOperation(spec, { outcome: "success", durationMs: Date.now() - startedAt })
    closeFavoriteDialog()
    showMessage(msg("favoriteAdded"), 2000, "info")
  } catch {
    reportOperation(spec, {
      outcome: "failed",
      error: msg("saveFailed"),
      durationMs: Date.now() - startedAt,
    })
    showMessage(msg("saveFailed"), 3000, "error")
  }
}

const handleDeleteEntry = (id: string) => {
  // eslint-disable-next-line no-alert
  if (!window.confirm(msg("confirmDelete"))) return
  const startedAt = Date.now()
  const spec = {
    module: "minimalBrowser" as const,
    action: "favorite.remove",
    title: msg("logFavoriteRemove"),
    target: entries.value.find((e) => e.id === id)?.name ?? "",
  }
  removeFavorite(id).then((ok) => {
    if (!ok) {
      showMessage(msg("saveFailed"), 3000, "error")
      return
    }
    reportOperation(spec, { outcome: "success", durationMs: Date.now() - startedAt })
  }).catch(() => {
    reportOperation(spec, {
      outcome: "failed",
      error: msg("saveFailed"),
      durationMs: Date.now() - startedAt,
    })
    showMessage(msg("saveFailed"), 3000, "error")
  })
}

// ==================== 外部打开 ====================

const handleOpenExternal = async () => {
  const url = currentUrl.value
  if (!url) return
  const electron = getElectronModules()
  await runLoggedOperation({
    module: "minimalBrowser",
    action: "browser.openExternal",
    title: msg("logOpenExternal"),
    target: safeUrlLabel(url),
  }, async () => {
    if (electron) {
      await electron.shell.openExternal(url)
    } else {
      window.open(url, "_blank", "noopener,noreferrer")
    }
  }, {
    classifyError: () => ({ error: msg("logOpenExternalFailed") }),
  }).catch(() => {
    showMessage(msg("logOpenExternalFailed"), 3000, "error")
  })
}

// ==================== 承载形态切换（主窗口 tab ⇄ 独立窗口） ====================

/**
 * 把浏览器页签移入独立浮动窗口（纯官方 API openWindow({tab})）。
 * 关闭浮动窗口时思源会自动把页签移回主窗口，无需反向操作。
 */
const handleToggleFloating = () => {
  const manager = (props.plugin as any).__minimalBrowser as
    | { openFloating: () => void }
    | undefined
  if (!manager) return
  void manager.openFloating()
}

// ==================== 设置 ====================

const handleSettingsSaved = () => {
  showSettings.value = false
  showMessage(msg("saveSuccess"), 2000, "info")
}

const handleSettingsSaveFailed = () => {
  showMessage(msg("saveFailed"), 3000, "error")
}
</script>

<style lang="scss">
@use './styles/index.scss';
</style>
