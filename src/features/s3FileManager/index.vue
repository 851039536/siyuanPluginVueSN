<!-- S3 文件管理器主面板 — 编排工具栏/面包屑/列表/右键菜单/各弹窗与传输进度 -->
<template>
  <div class="fm-panel">
    <!-- 头部：标题 + 关闭 -->
    <div class="fm-header">
      <!-- 标题："S3 文件管理" -->
      <span class="fm-header-title">{{ i18n.s3FileManager }}</span>
      <Button
        variant="ghost"
        size="xsmall"
        icon="close"
        :icon-size="14"
        :aria-label="i18n.close"
        @click="handleClose"
      />
    </div>

    <!-- 操作失败提示：面板遮罩会盖住全局 toast，必须在面板内反馈（不写控制台） -->
    <Message
      v-if="noticeDetail"
      class="fm-operation-notice"
      severity="warn"
      size="xsmall"
      closable
      @close="clearOperationNotice"
    >
      <div>{{ i18n.s3OperationFailedHint }}</div>
      <div class="fm-operation-notice-detail">
        {{ noticeDetail }}
      </div>
    </Message>

    <!-- 未配置引导空态 -->
    <div
      v-if="!isConfigured"
      class="fm-empty-config"
    >
      <IconWrapper
        name="s3FileManager"
        :size="40"
      />
      <!-- 引导："尚未配置 S3 连接，请先完成配置" -->
      <p>{{ i18n.notConfiguredGuide }}</p>
      <Button
        variant="primary"
        size="small"
        icon="settings"
        @click="showConfig = true"
      >
        {{ i18n.configTitle }}
      </Button>
    </div>

    <!-- 已配置：主体 -->
    <template v-else>
      <FmToolbar
        :busy="busy"
        :selected-count="selectedCount"
        :view-mode="prefs.viewMode"
        :search-query="searchQuery"
        :clipboard-count="clipboardCount"
        :paste-disabled="pasteDisabled"
        :i18n="i18n"
        @upload="handleUpload"
        @new-folder="showNewFolder = true"
        @download="handleDownload"
        @copy="openMoveCopy('copy')"
        @move="openMoveCopy('move')"
        @rename="openRename"
        @delete="handleDelete"
        @set-view="setViewMode"
        @open-log="showLog = true"
        @open-config="showConfig = true"
        @paste-here="handlePasteClipboard"
        @clear-clipboard="clearClipboard"
        @update:search-query="searchQuery = $event"
      />

      <FmBreadcrumb
        :path-segments="pathSegments"
        :bucket-label="s3Config.bucket"
        :is-at-root="isAtRoot"
        :loading="loading || refreshing"
        :item-count="sortedEntries.length"
        :i18n="i18n"
        @navigate-up="navigateUp"
        @navigate-segment="navigateToSegment"
        @refresh="refresh"
      />

      <!-- 浏览区：外部文件/文件夹拖入即上传到当前目录 -->
      <div
        class="fm-browse"
        @dragenter="externalDrop.onDragEnter"
        @dragover="externalDrop.onDragOver"
        @dragleave="externalDrop.onDragLeave"
        @drop="externalDrop.onDrop"
      >
        <!-- 进度条：传输与批量操作共用一段（共享 ProgressBar） -->
        <div
          v-if="progressInfo"
          class="fm-progress"
        >
          <ProgressBar
            :value="progressInfo.percent"
            :mode="progressInfo.indeterminate ? 'indeterminate' : 'determinate'"
            size="xsmall"
            :show-value="false"
          />
          <div class="fm-progress-info">
            <span class="fm-progress-label">{{ progressInfo.label }}</span>
            <span
              v-if="progressInfo.currentFile"
              class="fm-progress-file"
            >{{ progressInfo.currentFile }}</span>
            <span class="fm-progress-count">{{ progressInfo.done }} / {{ progressInfo.total }}</span>
            <!-- 传输取消（软取消：停止后续任务，在途文件传完后收尾） -->
            <Button
              v-if="transferring"
              variant="ghost"
              size="xsmall"
              dense
              icon="close"
              :icon-size="12"
              :title="i18n.cancelTransfer"
              :aria-label="i18n.cancelTransfer"
              @click="cancelTransfers"
            />
          </div>
        </div>

        <!-- 原位刷新失败：提示条固定在列表滚动区之外，旧列表继续可用 -->
        <div
          v-if="refreshError"
          class="fm-refresh-error"
          role="alert"
        >
          <IconWrapper
            name="error"
            :size="14"
          />
          <span class="fm-refresh-error-text">
            {{ i18n.refreshFailed }}
            <span class="fm-refresh-error-detail">{{ refreshError }}</span>
          </span>
          <Button
            variant="ghost"
            size="xsmall"
            @click="refresh"
          >
            {{ i18n.retry }}
          </Button>
        </div>

        <FmEntryList
          :entries="visibleEntries"
          :view-mode="prefs.viewMode"
          :loading="loading"
          :load-error="loadError"
          :has-more="hasMore"
          :sort-field="sortField"
          :sort-asc="sortAsc"
          :is-selected="isSelected"
          :i18n="i18n"
          @item-click="selectItemClick"
          @item-dblclick="handleItemDblclick"
          @item-contextmenu="handleContextmenu"
          @sort="toggleSort"
          @load-more="loadMore"
          @entry-drag-start="ensureSelected"
          @entry-drop-to-folder="handleEntryDropToFolder"
        />

        <!-- 拖入提示浮层："松开以上传到当前目录" -->
        <div
          v-if="externalDrop.isDragOver.value"
          class="fm-dropzone-overlay"
        >
          {{ i18n.dropToUpload }}
        </div>
      </div>
    </template>

    <!-- 右键菜单（共享 TieredMenu popup） -->
    <FmContextMenu
      :visible="contextMenu.visible"
      :x="contextMenu.x"
      :y="contextMenu.y"
      :items="contextMenuItems"
      :aria-label="i18n.contextMenuLabel"
      @select="handleMenuSelect"
      @close="contextMenu.visible = false"
    />

    <!-- 配置弹窗 -->
    <FmConfigDialog
      v-if="showConfig"
      :storage="storage"
      :i18n="i18n"
      @saved="handleConfigSaved"
      @close="showConfig = false"
    />

    <!-- 新建文件夹弹窗 -->
    <FmNameDialog
      v-if="showNewFolder"
      :title="i18n.newFolder"
      :i18n="i18n"
      @confirm="handleNewFolderConfirm"
      @close="showNewFolder = false"
    />

    <!-- 重命名弹窗 -->
    <FmNameDialog
      v-if="renameTarget"
      :title="i18n.rename"
      :initial-name="renameTarget.name"
      :i18n="i18n"
      @confirm="handleRenameConfirm"
      @close="renameTarget = null"
    />

    <!-- 移动/复制目标选择弹窗 -->
    <FmMoveCopyDialog
      v-if="moveCopyMode"
      :title="moveCopyMode === 'move' ? i18n.moveTo : i18n.copyTo"
      :root-prefix="getRootPrefix()"
      :bucket-label="s3Config.bucket"
      :require-client="requireClient"
      :i18n="i18n"
      @confirm="handleMoveCopyConfirm"
      @close="moveCopyMode = null"
    />

    <!-- 操作日志面板 -->
    <FmLogPanel
      v-if="showLog"
      :logs="logs"
      :i18n="i18n"
      :request-clear-confirm="requestClearLogsConfirm"
      @close="showLog = false"
    />

    <!-- 通用确认框（删除/清空日志/上传覆盖等危险操作） -->
    <Teleport to="body">
      <ConfirmDialog
        v-if="confirmState"
        :visible="true"
        :header="confirmState.title"
        :message="confirmState.message"
        :accept-label="confirmState.confirmText"
        :reject-label="confirmState.cancelText"
        :accept-severity="confirmState.danger ? 'danger' : 'primary'"
        @confirm="handleConfirmAccept"
        @cancel="handleConfirmCancel"
      />
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue"
import { showMessage } from "siyuan"
import Button from "@/components/Button.vue"
import ConfirmDialog from "@/components/ConfirmDialog.vue"
import IconWrapper from "@/components/IconWrapper.vue"
import Message from "@/components/Message.vue"
import ProgressBar from "@/components/ProgressBar.vue"
import type { TieredMenuItem } from "@/components/TieredMenu.vue"
import type { S3FileManagerStorage } from "./types/storage"
import type { S3Entry, S3FileManagerI18n } from "./types"
import { useS3FmClient } from "./composables/useS3FmClient"
import { useS3Entries } from "./composables/useS3Entries"
import { useS3Clipboard } from "./composables/useS3Clipboard"
import { resolveS3FmShortcut } from "./composables/shortcutKeys"
import { useS3Selection } from "./composables/useS3Selection"
import { useS3FileOps } from "./composables/useS3FileOps"
import { useS3Transfer } from "./composables/useS3Transfer"
import { useFileOpLogs } from "./composables/useFileOpLogs"
import { useExternalDrop } from "./composables/useExternalDrop"
import { useFmConfirm } from "./composables/useFmConfirm"
import { useFmPrefs } from "./composables/useFmPrefs"
import FmToolbar from "./components/FmToolbar.vue"
import { S3_FM_FIRST_OPEN_EVENT } from "./types"
import { isPrefixWithin } from "./utils"
import FmBreadcrumb from "./components/FmBreadcrumb.vue"
import FmEntryList from "./components/FmEntryList.vue"
import FmContextMenu from "./components/FmContextMenu.vue"
import FmConfigDialog from "./components/FmConfigDialog.vue"
import FmNameDialog from "./components/FmNameDialog.vue"
import FmMoveCopyDialog from "./components/FmMoveCopyDialog.vue"
import FmLogPanel from "./components/FmLogPanel.vue"

const props = defineProps<{
  storage: S3FileManagerStorage
  i18n: S3FileManagerI18n
  /** 关闭回调（由 createModalVueApp 的 buildProps 注入） */
  onClose: () => void
  /** 面板当前是否可见（persistent Modal 隐藏后仍挂载，快捷键必须据此停用） */
  isVisible: () => boolean
}>()

const { storage, i18n } = props

// ========== composables ==========

const {
  clipboardEntries, clipboardCount, hasClipboard, capture: captureClipboard, clear: clearClipboard,
} = useS3Clipboard()

const {
  s3Config,
  isConfigured,
  applyConfig,
  requireClient,
  loadConfig,
  getRootPrefix,
  saveScope,
  dispose: disposeS3Connections,
} = useS3FmClient({
  storage,
  i18n,
  onProfileChanged: () => {
    clearClipboard()
    invalidateCache()
    resetCapabilityProbe()
    clearSelection()
    if (isConfigured.value) {
      void loadDir(getRootPrefix(), true)
    }
  },
})

const {
  currentPrefix, entries, loading, loadError, refreshing, refreshError, sortField, sortAsc, sortedEntries, visibleEntries,
  hasMore, pathSegments, isAtRoot, loadDir, navigateUp,
  navigateToSegment, refresh, invalidateCache, resetCapabilityProbe, loadMore, toggleSort,
  searchQuery,
} = useS3Entries({ requireClient, getRootPrefix })

const { selectedEntries, selectedCount, isSelected, handleItemClick: selectItemClick, ensureSelected, clearSelection } = useS3Selection({ orderedEntries: sortedEntries })

const { logs, loadLogs, addLog, clearLogs } = useFileOpLogs({ storage })

const { confirmState, requestConfirm, handleConfirmAccept, handleConfirmCancel } = useFmConfirm()

const { prefs, setViewMode, loadPrefs } = useFmPrefs({ storage, sortField, sortAsc })

/** 清空日志确认（与删除共用统一确认框） */
function requestClearLogsConfirm(): void {
  void requestConfirm(
    i18n.clearLogs,
    i18n.confirmClearLogs,
    { confirmText: i18n.clearLogs, danger: true },
  ).then((ok) => {
    if (!ok) { return }
    void clearLogs()
    showMessage(i18n.logsCleared, 2000, "info")
  })
}

/** 写操作后：精准失效受影响前缀；只有当前目录受影响时才重新列举 */
async function afterMutation(affectedPrefixes?: string[]): Promise<void> {
  invalidateCache(affectedPrefixes)
  clearSelection()
  if (!affectedPrefixes || affectedPrefixes.length === 0) { return }
  const current = currentPrefix.value
  const currentAffected = affectedPrefixes.some((prefix) => isPrefixWithin(current, prefix))
  if (currentAffected) { await refresh() }
}

const { opBusy, opProgress, opError, createNewFolder, renameEntry, copyEntries, moveEntries, deleteEntries } = useS3FileOps({
  requireClient, i18n, addLog, afterMutation,
  isTransferring: () => transferring.value,
})

/**
 * 面板是否已卸载：卸载后在途传输/批量操作的收尾副作用（刷新列表等）不再触发，
 * 避免 persistent Modal 关闭后仍向后端发请求。
 */
let disposed = false
onUnmounted(() => { disposed = true })

const { transferring, transferProgress, transferError, uploadFiles, uploadDropped, downloadEntries, cancelTransfers } = useS3Transfer({
  requireClient, i18n,
  currentPrefix,
  getEntries: () => entries.value,
  addLog, afterMutation,
  requestConfirm,
  isDisposed: () => disposed,
})

const busy = computed(() => opBusy.value || transferring.value)

/** 粘贴会改变远端目录；操作/传输/目录加载/刷新进行中一律禁用（与快捷键同一门槛） */
const pasteDisabled = computed(() =>
  busy.value || loading.value || refreshing.value || !hasClipboard.value,
)

// 外部文件/文件夹拖入浏览区 → 上传到当前目录
const externalDrop = useExternalDrop((files) => {
  if (busy.value) { return }
  void uploadDropped(files)
})

// ========== 本地 UI 状态 ==========

const showConfig = ref(false)
const showNewFolder = ref(false)
const showLog = ref(false)
const renameTarget = ref<S3Entry | null>(null)
const moveCopyMode = ref<"move" | "copy" | null>(null)

/** 最近一次上传/下载或批量文件操作的失败短摘要 */
const noticeDetail = computed(() => transferError.value || opError.value)

function clearOperationNotice(): void {
  transferError.value = ""
  opError.value = ""
}

const contextMenu = ref<{ visible: boolean; x: number; y: number; entry: S3Entry | null }>({
  visible: false, x: 0, y: 0, entry: null,
})

/**
 * 统一进度视图模型：传输优先（含当前文件名），否则为批量操作进度。
 * `indeterminate`：进行中任务的字节数未知（存储端未回 Content-Length）且只有
 * 单个任务时，百分比无法计算 → 进度条切不定态（共享 ProgressBar 已支持）。
 */
const progressInfo = computed(() => {
  const transfer = transferProgress.value
  if (transfer) {
    return {
      label: transfer.label,
      currentFile: transfer.currentFile || undefined,
      done: transfer.done,
      total: transfer.total,
      percent: transfer.percent,
      indeterminate: transfer.indeterminate,
    }
  }
  const op = opProgress.value
  if (!op) { return null }
  return {
    label: op.label,
    currentFile: undefined,
    done: op.done,
    total: op.total,
    percent: Math.round((op.done / Math.max(op.total, 1)) * 100),
    indeterminate: false,
  }
})

// 跨目录导航后清空选中，避免残留 key/锚点干扰新目录的选择与计数
watch(currentPrefix, () => clearSelection())

// ========== 右键菜单项（按选中态动态生成） ==========

const contextMenuItems = computed<TieredMenuItem[]>(() => {
  const entry = contextMenu.value.entry
  const items: TieredMenuItem[] = []
  if (entry?.isFolder) {
    items.push({ key: "open", label: i18n.menuOpen, icon: "folder", disabled: busy.value })
  }
  items.push({ key: "download", label: i18n.download, icon: "download", disabled: busy.value })
  items.push({ key: "copy", label: i18n.copy, icon: "copy", disabled: busy.value })
  items.push({ key: "move", label: i18n.move, icon: "folderMove", disabled: busy.value })
  if (selectedCount.value <= 1) {
    items.push({ key: "rename", label: i18n.rename, icon: "edit", disabled: busy.value })
  }
  items.push({ key: "delete", label: i18n.delete, icon: "delete", danger: true, disabled: busy.value })
  return items
})

// ========== 列表交互 ==========

function handleItemDblclick(entry: S3Entry): void {
  if (entry.isFolder) {
    void loadDir(entry.key)
  }
}

function handleContextmenu(entry: S3Entry, ev: MouseEvent): void {
  ensureSelected(entry)
  contextMenu.value = { visible: true, x: ev.clientX, y: ev.clientY, entry }
}

// ========== 内部拖拽移动 ==========

function handleEntryDropToFolder(folder: S3Entry): void {
  // 排除目标文件夹自身（moveEntries 内部另有 destInsideSelf 守卫）
  const targets = selectedEntries.value.filter((e) => e.key !== folder.key)
  if (targets.length > 0) { void moveEntries(targets, folder.key) }
}

function handleMenuSelect(action: string): void {
  if (busy.value) { return }
  const entry = contextMenu.value.entry
  switch (action) {
    case "open":
      if (entry?.isFolder) { void loadDir(entry.key) }
      break
    case "download": handleDownload(); break
    case "copy": openMoveCopy("copy"); break
    case "move": openMoveCopy("move"); break
    case "rename":
      if (entry) { renameTarget.value = entry }
      break
    case "delete": handleDelete(); break
  }
}

// ========== 操作 ==========

function handleUpload(): void {
  if (busy.value) { return }
  void uploadFiles()
}

function handleDownload(): void {
  if (busy.value) { return }
  void downloadEntries(selectedEntries.value)
}

/** 粘贴到当前目录：直接复用现有复制管线（守卫、递归、重试、日志与精准刷新） */
function handlePasteClipboard(): void {
  if (pasteDisabled.value || clipboardEntries.value.length === 0) { return }
  void copyEntries([...clipboardEntries.value], currentPrefix.value)
}

function openMoveCopy(mode: "move" | "copy"): void {
  moveCopyMode.value = mode
}

function handleMoveCopyConfirm(destPrefix: string): void {
  const mode = moveCopyMode.value
  const entries = selectedEntries.value
  moveCopyMode.value = null
  // 弹窗仅由 openMoveCopy 打开（mode 恒非 null），非 copy 即 move
  if (mode === "copy") {
    void copyEntries(entries, destPrefix)
  } else {
    void moveEntries(entries, destPrefix)
  }
}

function openRename(): void {
  // 重命名按钮仅单选可用（FmToolbar 以 selectedCount !== 1 禁用）；
  // 仍显式判空：选中态与点击之间存在竞态窗口，非空断言会把空值带进弹窗
  const entry = selectedEntries.value[0]
  if (!entry) { return }
  renameTarget.value = entry
}

function handleRenameConfirm(newName: string): void {
  const target = renameTarget.value
  const trimmed = newName.trim()
  // 名称未变更时直接关闭：同名复制+删源会误删文件
  if (!target || trimmed === target.name) {
    renameTarget.value = null
    return
  }
  // 撞名预检：S3 的 CopyObject 对已存在目标静默覆盖，重命名必须先拦。
  // 与「新建文件夹」一致：拦下时保留弹窗，用户可直接改名，不必重开
  if (sortedEntries.value.some((e) => e.name === trimmed && e.key !== target.key)) {
    showMessage(`${i18n.nameExists}: ${trimmed}`, 4000, "error")
    return
  }
  renameTarget.value = null
  void renameEntry(target, trimmed)
}

function handleNewFolderConfirm(name: string): void {
  const trimmed = name.trim()
  // 撞名预检：PUT 0 字节占位是幂等操作，撞名不报错但会复用旧文件夹，
  // 提前拦截避免"新建成功"的误导
  if (sortedEntries.value.some((e) => e.name === trimmed)) {
    showMessage(`${i18n.nameExists}: ${trimmed}`, 4000, "error")
    return
  }
  showNewFolder.value = false
  void createNewFolder(currentPrefix.value, trimmed)
}

function handleDelete(): void {
  // 删除确认："确定删除选中的 N 项？文件夹将递归删除，此操作不可撤销"
  void requestConfirm(
    i18n.delete,
    `${i18n.confirmDelete} (${selectedEntries.value.length})`,
    { confirmText: i18n.delete, danger: true },
  ).then((ok) => {
    if (ok) { void deleteEntries(selectedEntries.value) }
  })
}

// ========== 配置保存回调 ==========

async function handleConfigSaved(payload: {
  config: typeof s3Config.value
  profileId: string
  revision: number
}): Promise<void> {
  const { config, profileId } = payload
  const scopeSaved = await saveScope({
    profileId,
    prefix: config.prefix,
    uploadTimeoutSec: config.uploadTimeoutSec,
  })
  if (!scopeSaved) {
    return
  }
  applyConfig(config)
  showConfig.value = false
  // 新连接/新浏览范围下的旧条目快照不可再用
  clearClipboard()
  // 旧连接的目录缓存、delimiter 探测与选中态全部失效，避免切换 bucket/endpoint 后展示脏数据
  invalidateCache()
  resetCapabilityProbe()
  clearSelection()
  // 允许保存不完整档案（仅回填草稿）：不可用时未建客户端，不能触发 requireClient 报错
  if (isConfigured.value) {
    void loadDir(getRootPrefix(), true)
  }
}

function handleClose(): void {
  props.onClose()
}

// ========== 文件快捷键（Ctrl/Cmd+C / Ctrl/Cmd+V） ==========

/** 可能有内部弹层打开：这些状态下快捷键必须让位给控件原生行为 */
const fmDialogOpen = computed(() =>
  showConfig.value
  || showNewFolder.value
  || renameTarget.value !== null
  || moveCopyMode.value !== null
  || showLog.value
  || confirmState.value !== null
  || contextMenu.value.visible,
)

const EDITABLE_TARGET_SELECTOR =
  'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]'

function isEditableShortcutTarget(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && target.closest(EDITABLE_TARGET_SELECTOR) !== null
}

/**
 * 捕获阶段监听：面板可见且焦点不在可编辑区/弹窗时接管文件级复制粘贴。
 * 只有 resolveS3FmShortcut 确认有实际动作才阻止默认行为，文本复制粘贴不受影响。
 */
function handleFmKeydown(ev: KeyboardEvent): void {
  const action = resolveS3FmShortcut({
    key: ev.key,
    ctrlKey: ev.ctrlKey,
    metaKey: ev.metaKey,
    altKey: ev.altKey,
    shiftKey: ev.shiftKey,
    repeat: ev.repeat,
    isComposing: ev.isComposing,
    editableTarget: isEditableShortcutTarget(ev.target),
    uiBlocked: !props.isVisible() || !isConfigured.value || fmDialogOpen.value,
    busy: busy.value || loading.value || refreshing.value,
    hasSelection: selectedCount.value > 0,
    hasClipboard: hasClipboard.value,
  })
  if (!action) { return }

  ev.preventDefault()
  ev.stopImmediatePropagation()
  if (action === "copy") {
    captureClipboard(selectedEntries.value)
  } else {
    handlePasteClipboard()
  }
}

// ========== 初始化 ==========

/**
 * 首次打开才发起目录列举：persistent Modal 在插件启动时预热挂载（index.ts
 * 的 open+close），onMounted 只加载配置/日志/偏好这些纯本地数据；
 * 目录列举是真实网络请求，延迟到 S3FileManager.open() 发出首次打开事件。
 */
let firstOpenLoaded = false
function loadDirOnFirstOpen(): void {
  if (firstOpenLoaded || !isConfigured.value) { return }
  firstOpenLoaded = true
  void loadDir(getRootPrefix())
}
window.addEventListener(S3_FM_FIRST_OPEN_EVENT, loadDirOnFirstOpen)
window.addEventListener("keydown", handleFmKeydown, true)
onUnmounted(() => {
  window.removeEventListener(S3_FM_FIRST_OPEN_EVENT, loadDirOnFirstOpen)
  window.removeEventListener("keydown", handleFmKeydown, true)
  clearClipboard()
  disposeS3Connections()
})

onMounted(async () => {
  await Promise.all([loadConfig(), loadLogs()])
  await loadPrefs()
  // 预热挂载期间用户可能已经点开了面板（事件先于本监听注册的场景不存在——
  // 事件在 open() 同步派发，而本监听在 onMounted 注册，之后才可能收到）；
  // 兜底检查当前面板可见性：open 状态下直接加载
  loadDirOnFirstOpen()
})
</script>

<style scoped lang="scss">
@use "./styles/index.scss";
</style>
