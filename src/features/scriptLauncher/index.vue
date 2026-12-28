<!-- 脚本启动器 - 主面板 -->
<template>
  <div class="script-launcher-panel">
    <div class="script-launcher__toolbar">
      <Button
        variant="primary"
        size="xsmall"
        icon="add"
        @click="openCreateDialog"
      >
        {{ i18n.addScript }}
      </Button>
      <Button
        variant="secondary"
        size="xsmall"
        icon="plus"
        @click="triggerImport"
      >
        {{ i18n.importScript }}
      </Button>
      <input
        ref="fileInputRef"
        type="file"
        :accept="IMPORT_ACCEPT"
        style="display: none"
        @change="handleImportFile"
      >
      <Button
        variant="secondary"
        size="xsmall"
        icon="refresh"
        @click="handleRefresh"
      >
        {{ i18n.refresh }}
      </Button>
      <Button
        variant="ghost"
        size="xsmall"
        icon="folder"
        title="打开 data/storage/sc/"
        @click="openScFolder"
      />
    </div>

    <div class="script-launcher__options">
      <Switch
        v-model="settings.builtinMonitor"
        size="xsmall"
        :label="i18n.builtinMonitor"
        :title="i18n.builtinMonitorDesc"
        @change="handleSettingsChange"
      />
      <span class="script-launcher__options-desc">
        {{ i18n.builtinMonitorDesc }}
      </span>
    </div>

    <RunningMonitor
      :processes="processes"
      :expanded="settings.monitorExpanded"
      :settings-enabled="settings.builtinMonitor"
      :i18n="i18n"
      @toggle="toggleMonitor"
      @stop="handleStop"
      @stop-all="handleStopAll"
      @clear-all="clearOutputs"
      @dismiss="dismissProcess"
    />

    <ScriptList
      :scripts="scripts"
      :i18n="i18n"
      @add="openCreateDialog"
      @edit="handleEdit"
      @delete="handleDelete"
      @run="handleRun"
    />

    <ScriptEditor
      :visible="showEditor"
      :i18n="i18n"
      :script="selectedScript"
      :content="editingContent"
      @close="closeEditor"
      @save="handleSave"
    />

    <Teleport to="body">
      <ConfirmDialog
        v-model:visible="deleteConfirmVisible"
        :header="i18n.deleteScript || ''"
        :message="i18n.confirmDelete || ''"
        :accept-label="i18n.deleteScript || ''"
        :reject-label="i18n.cancel || ''"
        :accept-loading="deleting"
        @confirm="confirmDelete"
      />
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import type { Plugin } from "siyuan"
import type {
  CreateScriptDTO,
  RunningProcess,
  Script,
} from "./types"
import type { I18n } from "./types/index"
import type { StopResult } from "./composables/useScriptRunner"
import { showMessage } from "siyuan"
import {
  onMounted,
  onUnmounted,
  ref,
} from "vue"
import Button from "@/components/Button.vue"
import ConfirmDialog from "@/components/ConfirmDialog.vue"
import Switch from "@/components/Switch.vue"
import { getNodeProcessModules } from "@/utils/nodeModules"
import { reportOperation } from "@/utils/operationLog"
import { getErrorMessage } from "@/utils/stringUtils"
import RunningMonitor from "./components/RunningMonitor.vue"
import ScriptEditor from "./components/ScriptEditor.vue"
import ScriptList from "./components/ScriptList.vue"
import { useScriptLauncher } from "./composables/useScriptRunner"
import { useScriptStorage } from "./composables/useScriptStorage"
import {
  DEFAULT_SCRIPT_LAUNCHER_SETTINGS,
} from "./types"

interface Props {
  i18n: I18n
  plugin: Plugin
}

const props = defineProps<Props>()

const {
  storage,
  scripts,
  loadScripts,
  addScript,
  updateScript,
  deleteScript,
} = useScriptStorage(props.plugin)

const settings = ref({ ...DEFAULT_SCRIPT_LAUNCHER_SETTINGS })
const processes = ref<RunningProcess[]>([])
const showEditor = ref(false)
const selectedScript = ref<Script | null>(null)
const editingContent = ref("")
const fileInputRef = ref<HTMLInputElement>()

const {
  launchScript,
  stopProcess,
  stopAllProcesses,
  cleanupOnDestroy,
  restoreProcesses,
  deactivate,
} = useScriptLauncher({
  settings,
  processes,
  // 输出写入的是数组内对象字段，必须重新赋值数组（浅拷贝）才能触发 Vue 响应式更新
  onProcessUpdated: () => {
    processes.value = [...processes.value]
  },
  persist: {
    load: () => storage.loadRunningProcesses(),
    save: (list) => storage.saveRunningProcesses(list),
  },
})

/** 导入文件接受的扩展名 */
const IMPORT_ACCEPT = ".py,.pyw,.sh,.bash,.ps1,.js,.mjs,.bat,.cmd,.txt"

const handleSettingsChange = async () => {
  await storage.saveSettings({ ...settings.value })
}

const toggleMonitor = async () => {
  settings.value.monitorExpanded = !settings.value.monitorExpanded
  await storage.saveSettings({ ...settings.value })
}

/** 停止失败原因码 → 用户提示文案 */
const stopFailureMessage = (result: StopResult): string => {
  if (result.reason === "env") return props.i18n.envNotSupported || ""
  if (result.reason === "notRunning") return props.i18n.processNotRunning || ""
  return props.i18n.processStopFailed || ""
}

const handleStop = async (id: string) => {
  const result = await stopProcess(id)
  if (result.ok) {
    showMessage(props.i18n.processStopped || "", 2000, "info")
  } else {
    showMessage(stopFailureMessage(result), 3000, "error")
  }
}

const handleStopAll = async () => {
  const count = await stopAllProcesses()
  if (count > 0) showMessage(props.i18n.processStopped || "", 2000, "info")
}

const clearOutputs = () => {
  for (const p of processes.value) {
    p.stdout = ""
    p.stderr = ""
  }
  processes.value = [...processes.value]
}

const dismissProcess = async (id: string) => {
  const target = processes.value.find((p) => p.id === id)
  // 运行中的条目点“关闭”= 先停止进程再移除；停止失败则保留条目，
  // 避免进程仍在后台跑却脱离监控列表成为孤儿
  if (target && target.status === "running") {
    const result = await stopProcess(id)
    if (!result.ok) {
      showMessage(stopFailureMessage(result), 3000, "error")
      return
    }
  }
  processes.value = processes.value.filter((p) => p.id !== id)
  // 移除后同步落盘，避免重启后残留“幽灵进程”
  void storage.saveRunningProcesses(processes.value).catch(() => { /* 落盘失败不影响主流程 */ })
}

const handleRefresh = async () => {
  try {
    await loadScripts()
  } catch {
    showMessage(props.i18n.loadFailed || "", 3000, "error")
  }
}

const openScFolder = async () => {
  try {
    const node = getNodeProcessModules()
    if (!node) {
      showMessage(props.i18n.envNotSupported || "", 2000, "error")
      return
    }
    const wsRoot = await storage.getWorkspaceRoot()
    const scPath = wsRoot ? `${wsRoot}/data/storage/sc` : "data/storage/sc"
    // exec 默认经 shell 执行，无需显式 shell: true
    node.child_process.exec(`start "" "${scPath}"`)
  } catch {
    showMessage(props.i18n.openFailed || "", 2000, "error")
  }
}

const openCreateDialog = () => {
  selectedScript.value = null
  editingContent.value = ""
  showEditor.value = true
}

const closeEditor = () => {
  showEditor.value = false
  selectedScript.value = null
  editingContent.value = ""
}

const handleRun = async (script: Script) => {
  const filePath = await storage.getScriptPath(script.fileName)
  if (!filePath) {
    showMessage(props.i18n.scriptPathNotFound || "", 3000, "error")
    return
  }
  const startedAt = Date.now()
  const external = script.language === "other" || !settings.value.builtinMonitor
  const spec = {
    module: "scriptLauncher" as const,
    action: "script.run",
    title: props.i18n.logRunScript || props.i18n.runScript || "",
    target: script.name,
    facts: [{
      label: props.i18n.logRunMode || "",
      value: external
        ? (props.i18n.logRunModeExternal || "")
        : (props.i18n.logRunModeMonitor || ""),
    }],
  }
  try {
    const result = await launchScript(script, filePath)
    if (result.ok) {
      reportOperation(spec, { outcome: "success", durationMs: Date.now() - startedAt })
      // 内置监听模式下监控条目出现即为反馈；系统默认程序打开时给出轻提示
      if (external) {
        showMessage(props.i18n.openedExternally || "", 2000, "info")
      }
      await storage.updateLastRun(script.id)
      await loadScripts()
    } else {
      const msg = result.reason === "env"
        ? props.i18n.launchFailedEnvNotSupported
        : props.i18n.launchFailed
      reportOperation(spec, {
        outcome: "failed",
        error: msg || props.i18n.launchFailed || "",
        durationMs: Date.now() - startedAt,
      })
      showMessage(msg || "", 3000, "error")
    }
  } catch (error: unknown) {
    reportOperation(spec, {
      outcome: "failed",
      error: props.i18n.launchFailed || "",
      durationMs: Date.now() - startedAt,
    })
    throw error
  }
}

const handleEdit = async (script: Script) => {
  selectedScript.value = script
  editingContent.value = (await storage.loadContent(script.fileName)) || ""
  showEditor.value = true
}

const handleSave = async (data: CreateScriptDTO) => {
  const editing = selectedScript.value
  const startedAt = Date.now()
  const spec = {
    module: "scriptLauncher" as const,
    action: "script.save",
    title: props.i18n.logSaveScript || props.i18n.save || "",
    target: data.name,
    facts: [{
      label: props.i18n.logOperation || "",
      value: editing ? (props.i18n.logUpdate || "") : (props.i18n.logCreate || ""),
    }],
  }
  try {
    if (editing) {
      const ok = await updateScript(editing.id, data)
      if (!ok) {
        // 更新失败（如脚本已被删除）：不报成功、不关闭编辑器，保留用户正在编辑的内容
        reportOperation(spec, {
          outcome: "failed",
          error: props.i18n.saveFailed || "",
          durationMs: Date.now() - startedAt,
        })
        showMessage(props.i18n.saveFailed || "", 3000, "error")
        return
      }
      reportOperation(spec, {
        outcome: "success",
        durationMs: Date.now() - startedAt,
      })
      showMessage(props.i18n.updateSuccess || "", 2000, "info")
    } else {
      await addScript(data)
      reportOperation(spec, { outcome: "success", durationMs: Date.now() - startedAt })
      showMessage(props.i18n.createSuccess || "", 2000, "info")
    }
    closeEditor()
  } catch (error: unknown) {
    reportOperation(spec, {
      outcome: "failed",
      error: props.i18n.saveFailed || "",
      durationMs: Date.now() - startedAt,
    })
    showMessage(
      getErrorMessage(error) || props.i18n.saveFailed || "",
      3000,
      "error",
    )
  }
}

// ========== 删除确认（统一 ConfirmDialog，替代 window.confirm） ==========

const deleteConfirmVisible = ref(false)
const deletePendingScript = ref<Script | null>(null)
const deleting = ref(false)

const handleDelete = (script: Script) => {
  deletePendingScript.value = script
  deleteConfirmVisible.value = true
}

const confirmDelete = async () => {
  const script = deletePendingScript.value
  if (!script || deleting.value) return
  deleting.value = true
  const startedAt = Date.now()
  const spec = {
    module: "scriptLauncher" as const,
    action: "script.delete",
    title: props.i18n.logDeleteScript || props.i18n.deleteScript || "",
    target: script.name,
  }
  try {
    const ok = await deleteScript(script.id)
    if (!ok) {
      // 删除失败（如脚本已不存在）：不报成功、不关闭确认框
      reportOperation(spec, {
        outcome: "failed",
        error: props.i18n.deleteFailed || "",
        durationMs: Date.now() - startedAt,
      })
      showMessage(props.i18n.deleteFailed || "", 3000, "error")
      return
    }
    reportOperation(spec, {
      outcome: "success",
      durationMs: Date.now() - startedAt,
    })
    showMessage(props.i18n.deleteSuccess || "", 2000, "info")
    deleteConfirmVisible.value = false
  } catch (error: unknown) {
    reportOperation(spec, {
      outcome: "failed",
      error: props.i18n.deleteFailed || "",
      durationMs: Date.now() - startedAt,
    })
    showMessage(
      getErrorMessage(error) || props.i18n.deleteFailed || "",
      3000,
      "error",
    )
  } finally {
    deleting.value = false
  }
}

const triggerImport = () => {
  fileInputRef.value?.click()
}

const handleImportFile = async (event: Event) => {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  const startedAt = Date.now()
  const spec = {
    module: "scriptLauncher" as const,
    action: "script.import",
    title: props.i18n.logImportScript || props.i18n.importScript || "",
    target: file.name,
  }
  try {
    const content = await file.text()
    await storage.importFileContent(file.name, content)
    await loadScripts()
    reportOperation(spec, { outcome: "success", durationMs: Math.max(0, Date.now() - startedAt) })
    showMessage(props.i18n.importSuccess || "", 2000, "info")
  } catch (error: unknown) {
    reportOperation(spec, {
      outcome: "failed",
      error: props.i18n.importFailed || "",
      durationMs: Math.max(0, Date.now() - startedAt),
    })
    showMessage(getErrorMessage(error) || props.i18n.importFailed || "", 3000, "error")
  } finally {
    input.value = ""
  }
}

onMounted(async () => {
  // 先同步注册插件卸载钩子，避免快速关闭面板错过注册时机
  ;(props.plugin as any).__scriptLauncher?.setOnDestroy?.(() => {
    cleanupOnDestroy()
  })
  try {
    settings.value = await storage.loadSettings()
  } catch {
    /* 读取失败时保持默认设置 */
  }
  // 恢复上次会话遗留的进程（思源意外退出后仍在后台跑的进程）
  try {
    const restored = await restoreProcesses()
    if (restored.length > 0) {
      processes.value = restored
      // 恢复后立即落盘（统一 persisted 标记），与内存状态保持一致
      void storage.saveRunningProcesses(processes.value).catch(() => { /* 落盘失败不影响主流程 */ })
      const restoredMsg = props.i18n.restoredProcess?.replace("{count}", String(restored.length))
      if (restoredMsg) showMessage(restoredMsg, 3000, "info")
    }
  } catch {
    /* 恢复失败不阻塞面板使用 */
  }
})

onUnmounted(() => {
  // 解除活跃面板注册（输出事件静默累积，重开面板由 restore 接回）
  deactivate()
  // 面板关闭时同步落盘当前进程状态（停止/移除后不残留旧记录）
  void storage.saveRunningProcesses(processes.value).catch(() => { /* 落盘失败不影响主流程 */ })
  ;(props.plugin as any).__scriptLauncher?.setOnDestroy?.(null)
})
</script>

<style lang="scss">
@use "./styles/index.scss";
</style>
