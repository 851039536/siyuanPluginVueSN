<!-- gitPush 工作区文件浏览器（只读 Explorer：整库文件树 + 路径筛选 + 类型预览 + 变更角标 + 底部项目脚本面板） -->
<template>
  <!-- 外壳（遮罩 / 定位 / 层级 / Esc / 焦点归还 / 过渡）由共享 Dialog 承担 -->
  <!-- Teleport 到 body：卡片内弹窗脱离面板 overflow，避免顶部标题栏被裁切 -->
  <Teleport to="body">
    <Dialog
      class="we-dialog"
      :visible="true"
      size="large"
      :draggable="true"
      :closable="false"
      :aria-label="i18n.workspaceFilesTitle"
      @update:visible="emit('close')"
    >
      <!-- 标题行：图标 + 标题 + 项目名 + 关闭 -->
      <template #header="{ headerId }">
        <div class="we-header">
          <div class="we-title-row">
            <!-- 拖拽提示（tooltip："按住标题栏拖动窗口"；标题栏任意空白处均可拖动） -->
            <Icon
              icon="mdi:drag-vertical"
              height="12"
              class="we-drag-grip"
              :title="i18n.workspaceFilesDragHint"
            />
            <Icon
              icon="mdi:file-tree-outline"
              height="12"
            />
            <span
              :id="headerId"
              class="we-title"
            >{{ i18n.workspaceFilesTitle }}</span>
            <span
              class="we-subtitle"
              :title="projectPath"
            >{{ project.name }}</span>
          </div>
          <Button
            variant="ghost"
            size="xsmall"
            dense
            icon="close"
            :title="i18n.close"
            @click="emit('close')"
          />
        </div>
      </template>

      <!-- 工具栏：模式切换 +（文件）路径筛选 /（内容）关键词 + 计数 + 刷新 -->
      <div class="we-toolbar">
        <div
          class="we-mode"
          role="group"
          :aria-label="i18n.workspaceSearchModeLabel"
        >
          <Button
            variant="ghost"
            size="xsmall"
            dense
            icon="fileTree"
            :aria-pressed="mode === 'files'"
            :title="i18n.workspaceFilesTitle"
            @click="mode = 'files'"
          >
            {{ i18n.workspaceSearchModeFiles }}
          </Button>
          <Button
            variant="ghost"
            size="xsmall"
            dense
            icon="search"
            :aria-pressed="mode === 'content'"
            :title="i18n.workspaceSearchTitle"
            @click="mode = 'content'"
          >
            {{ i18n.workspaceSearchModeContent }}
          </Button>
        </div>
        <template v-if="mode === 'files'">
          <!-- 筛选输入框（placeholder："筛选文件路径..."） -->
          <Input
            v-model="query"
            class="we-search"
            size="xsmall"
            :placeholder="i18n.workspaceFilesSearchPlaceholder"
            prefix-icon="search"
            clearable
            autocomplete="off"
          />
          <!-- 文件计数："共 N 个文件"（筛选时显示命中数） -->
          <span class="we-toolbar-count">{{ countText }}</span>
          <!-- 全部收起（有展开目录时才可用；tooltip："全部收起"） -->
          <Button
            variant="ghost"
            size="xsmall"
            dense
            icon="chevronRight"
            :disabled="query.trim().length > 0 || expandedDirs.size === 0"
            :title="i18n.workspaceFilesCollapseAll"
            @click="collapseAll"
          />
        </template>
        <template v-else>
          <!-- 内容搜索框（placeholder："搜索文件内容..."） -->
          <Input
            v-model="contentQuery"
            class="we-search"
            size="xsmall"
            :placeholder="i18n.workspaceSearchPlaceholder"
            prefix-icon="search"
            clearable
            autocomplete="off"
          />
          <span class="we-toolbar-count">{{ searchCountText }}</span>
        </template>
        <!-- 刷新文件列表（git ls-files，一次进程调用；tooltip："刷新文件列表"） -->
        <Button
          variant="ghost"
          size="xsmall"
          dense
          icon="refresh"
          :loading="loading"
          :title="i18n.workspaceFilesRefresh"
          @click="refresh"
        />
      </div>

      <!-- 内容搜索选项：大小写 / 全词 / 正则 + 路径过滤 -->
      <div
        v-if="mode === 'content'"
        class="we-search-options"
      >
        <Button
          variant="ghost"
          text
          size="xsmall"
          :aria-pressed="searchCaseSensitive"
          :aria-label="i18n.workspaceSearchCaseSensitive"
          :title="i18n.workspaceSearchCaseSensitive"
          @click="searchCaseSensitive = !searchCaseSensitive"
        >
          Aa
        </Button>
        <Button
          variant="ghost"
          text
          size="xsmall"
          :aria-pressed="searchWholeWord"
          :aria-label="i18n.workspaceSearchWholeWord"
          :title="i18n.workspaceSearchWholeWord"
          @click="searchWholeWord = !searchWholeWord"
        >
          {{ i18n.workspaceSearchWholeWord }}
        </Button>
        <Button
          variant="ghost"
          size="xsmall"
          dense
          icon="regex"
          :aria-pressed="searchRegex"
          :aria-label="i18n.workspaceSearchRegex"
          :title="i18n.workspaceSearchRegex"
          @click="searchRegex = !searchRegex"
        />
        <Input
          v-model="searchPathFilter"
          class="we-path-filter"
          size="xsmall"
          :placeholder="i18n.workspaceSearchPathFilter"
          :aria-label="i18n.workspaceSearchPathFilter"
          prefix-icon="filter"
          clearable
          autocomplete="off"
        />
      </div>

      <!-- 内容搜索提示：命中截断 / 文件数上限 / 已跳过文件 -->
      <div
        v-if="searchNotice"
        class="we-notice"
      >
        <Icon
          icon="mdi:alert-circle-outline"
          height="12"
        />
        {{ searchNotice }}
      </div>

      <!-- 文件数超出上限提示："文件过多，仅显示前 N 个" -->
      <div
        v-if="mode === 'files' && truncatedNotice"
        class="we-notice"
      >
        <Icon
          icon="mdi:alert-circle-outline"
          height="12"
        />
        {{ truncatedNotice }}
      </div>

      <!-- 刷新失败但仍有缓存内容：横幅提示，不清空已展示的树（"读取文件列表失败"） -->
      <div
        v-if="error && files.length > 0"
        class="we-notice we-notice--error"
      >
        <Icon
          icon="mdi:alert-circle-outline"
          height="12"
        />
        {{ `${i18n.workspaceFilesLoadFailed}: ${error}` }}
      </div>

      <!-- 主体：上方文件区 + 底部项目脚本面板（展开时纵向分栏可拖高；收起时只留面板头） -->
      <div class="we-body">
        <template v-if="scriptsOpen">
          <Splitter
            class="we-body-split"
            layout="vertical"
            :gutter-size="8"
            state-key="gitpush-workspace-explorer-vertical"
            state-storage="local"
          >
            <SplitterPanel
              :size="72"
              :min-size="35"
            >
              <div class="we-main">
                <WorkspaceExplorerMain
                  v-bind="mainProps"
                  @select="selectFile"
                  @navigate="selectFile"
                  @toggle-dir="toggleDir"
                  @open-changes="(path) => emit('openChanges', path)"
                  @history="openHistory"
                  @search-open="openSearchResult"
                  @refresh="refresh"
                />
              </div>
            </SplitterPanel>
            <SplitterPanel
              :size="28"
              :min-size="14"
            >
              <ScriptRunnerPanel
                :project="project"
                :i18n="i18n"
                :expanded="true"
                @toggle="scriptsOpen = false"
                @open-file="openSearchResult"
              />
            </SplitterPanel>
          </Splitter>
        </template>
        <template v-else>
          <div class="we-main">
            <WorkspaceExplorerMain
              v-bind="mainProps"
              @select="selectFile"
              @navigate="selectFile"
              @toggle-dir="toggleDir"
              @open-changes="(path) => emit('openChanges', path)"
              @history="openHistory"
              @search-open="openSearchResult"
              @refresh="refresh"
            />
          </div>
          <ScriptRunnerPanel
            :project="project"
            :i18n="i18n"
            :expanded="false"
            @toggle="scriptsOpen = true"
            @open-file="openSearchResult"
          />
        </template>
      </div>
    </Dialog>
  </Teleport>

  <!-- FileHistoryDialog 自行 Teleport 到 body：与工作区弹窗平级，避免被 Dialog 内容区裁剪 -->
  <FileHistoryDialog
    v-if="historyVisible"
    v-model:visible="historyVisible"
    :project="project"
    :file-path="historyPath"
  />
</template>

<script setup lang="ts">
// gitPush 工作区文件浏览器（编排层：数据经 manager 按需拉取，树行由 utils/fileTree 构建，
// 文件主区 / 树 / 预览 / 底部项目脚本面板均为纯展示子组件）
import type { FileChange, GitProject } from "../../types"
import { Icon } from "@iconify/vue"
import { computed, ref, watch } from "vue"
import {
  buildFlatPathRows,
  buildPathTreeRows,
  collectDirectoryPaths,
  filterPathsByQuery,
  pickInitialWorkspaceFile,
  resolveValidPath,
} from "../../utils"
import { useCardServices } from "../../composables/useCardServices"
import { WORKSPACE_SCRIPTS_OPEN_KEY } from "../../composables/useWorkspaceExplorer"
import { useWorkspaceFiles } from "../../composables/useWorkspaceFiles"
import { useWorkspaceSearch } from "../../composables/useWorkspaceSearch"
import { WORKSPACE_SEARCH_MAX_FILES } from "../../utils/workspaceSearch"
import Button from "@/components/Button.vue"
import Dialog from "@/components/Dialog.vue"
import Input from "@/components/Input.vue"
import Splitter from "@/components/Splitter.vue"
import SplitterPanel from "@/components/SplitterPanel.vue"
import { safeLocalGet, safeLocalSet, safeSessionGet, safeSessionSet } from "@/utils/webStore"
import ScriptRunnerPanel from "./ScriptRunnerPanel.vue"
import WorkspaceExplorerMain from "./WorkspaceExplorerMain.vue"
import FileHistoryDialog from "./FileHistoryDialog.vue"

const props = defineProps<{
  project: GitProject
  i18n: Record<string, any>
  /** 当前工作区变更文件（与 CHANGES Tab 同源，用于树上的 M/A/D/R/U 角标） */
  changes: FileChange[]
}>()

const emit = defineEmits<{
  close: []
  /** 点击变更角标：父层切到工作区 Tab（并关闭本弹窗） */
  openChanges: [path: string]
}>()

/** 单次最多展示的文件数（超大仓库保护；超出部分不渲染但计数照实说明） */
const MAX_FILES = 20000

const { services } = useCardServices(() => props.project)
const i18n = props.i18n

/** 当前设备有效路径（多设备适配；空串 = 本项目在本机不可用） */
const projectPath = computed(() => resolveValidPath(props.project))

const { files, loading, error, refresh: refreshFiles } = useWorkspaceFiles(
  () => projectPath.value,
  (dir) => services.manager.getWorkspaceFiles(dir),
)

/** 路径筛选词（大小写不敏感子串；筛选时自动展开命中路径的目录） */
const query = ref("")

// ── 目录展开态持久化（按项目记忆到 localStorage：下次打开保持上次的展开结构）──
const EXPANDED_KEY = `gitpush-workspace-explorer-expanded:${props.project.id}`

/** 读取持久化的展开集（缺失 / 格式非法 / 无存储能力时回退空集 = 全部收起） */
function readExpandedDirs(): Set<string> {
  const raw = safeLocalGet(EXPANDED_KEY)
  if (!raw) return new Set()
  try {
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed)
      ? new Set(parsed.filter((item): item is string => typeof item === "string"))
      : new Set()
  } catch {
    return new Set()
  }
}

/** 已展开目录集合（初始值来自上次会话的记忆） */
const expandedDirs = ref<ReadonlySet<string>>(readExpandedDirs())
watch(expandedDirs, (dirs) => {
  safeLocalSet(EXPANDED_KEY, JSON.stringify([...dirs]))
})

/** 当前预览文件（相对仓库根；空串 = 未选中） */
const selectedPath = ref("")
/** 预览重读序号（刷新列表后递增：选中路径没变，磁盘内容也可能已变） */
const reloadKey = ref(0)

// ── 左栏模式：文件树 / 内容搜索（只读；结果点开后在预览里定位到行）──
const mode = ref<"files" | "content">("files")
const contentQuery = ref("")
const searchPathFilter = ref("")
const searchCaseSensitive = ref(false)
const searchWholeWord = ref(false)
const searchRegex = ref(false)
const {
  results: searchResults,
  totalMatches: searchTotalMatches,
  scannedFiles: searchScannedFiles,
  candidateFiles: searchCandidateFiles,
  skippedFiles: searchSkippedFiles,
  truncated: searchTruncated,
  fileCapReached: searchFileCapReached,
  scanning: searchScanning,
  error: searchError,
} = useWorkspaceSearch({
  i18n,
  projectPath: () => projectPath.value,
  files: () => files.value,
  query: () => contentQuery.value,
  pathFilter: () => searchPathFilter.value,
  options: () => ({
    caseSensitive: searchCaseSensitive.value,
    wholeWord: searchWholeWord.value,
    regex: searchRegex.value,
  }),
  enabled: () => mode.value === "content",
  reloadKey: () => reloadKey.value,
})

/** 预览定位目标行（0 = 不定位）；由搜索结果点击设置 */
const focusLine = ref(0)
const focusColumn = ref(0)
/** 同一行重复点击时递增，通知预览重新滚动 */
const focusKey = ref(0)

function clearFocus(): void {
  focusLine.value = 0
  focusColumn.value = 0
}

/** 文件树 / Markdown 站内链接切换文件：清掉上一处搜索定位 */
function selectFile(path: string): void {
  selectedPath.value = path
  clearFocus()
}

/** 搜索结果点击：切换预览文件并定位到命中行（列用于长行横向滚动） */
function openSearchResult(path: string, line: number, column: number): void {
  selectedPath.value = path
  focusLine.value = line
  focusColumn.value = column
  focusKey.value += 1
}

watch(mode, () => {
  clearFocus()
})

/** 文件历史弹窗（叠在本弹窗之上，关闭时只收起子弹窗） */
const historyVisible = ref(false)
const historyPath = ref("")

function openHistory(path: string) {
  if (!path) return
  historyPath.value = path
  historyVisible.value = true
}

// ── 底部项目脚本面板展开态（默认收起：打开本弹窗的主意图是看文件；展开后跨启动记住）──
const scriptsOpen = ref(safeLocalGet(WORKSPACE_SCRIPTS_OPEN_KEY) === "1")
watch(scriptsOpen, (open) => {
  safeLocalSet(WORKSPACE_SCRIPTS_OPEN_KEY, open ? "1" : "0")
})

/** 用户点「刷新」：列表刷新（可能复用打开时的在飞请求）后一定重读当前文件 */
let manualRefresh = false
/** 手动刷新也合并：连点期间共用一次列表等待与一次预览重读 */
let manualRefreshTask: Promise<void> | null = null
function refresh(): Promise<void> {
  if (manualRefreshTask) return manualRefreshTask
  manualRefresh = true
  const task = (async () => {
    try {
      await refreshFiles()
      reloadKey.value++
    } finally {
      manualRefresh = false
      manualRefreshTask = null
    }
  })()
  manualRefreshTask = task
  return task
}

/** 过滤后的全量路径（先过滤后截断：超出上限时筛选仍覆盖全库，而不是只搜前 N 个） */
const filteredFiles = computed(() => filterPathsByQuery(files.value, query.value))

/** 截断后的渲染集（超出上限只取前 N 条） */
const shownFiles = computed(() => (
  filteredFiles.value.length > MAX_FILES ? filteredFiles.value.slice(0, MAX_FILES) : filteredFiles.value
))

/** 超出上限提示（不超限时为 null） */
const truncatedNotice = computed(() => (
  filteredFiles.value.length > MAX_FILES
    ? i18n.workspaceFilesCapped.replace("{0}", String(MAX_FILES))
    : ""
))

/** 计数文案：无筛选时为总数；有筛选时为「命中 / 总数」，避免「共 12 个文件」分不清是命中还是全库 */
const countText = computed(() => {
  const total = files.value.length
  const matched = filteredFiles.value.length
  const value = query.value.trim() ? `${matched} / ${total}` : String(matched)
  return i18n.workspaceFilesCount.replace("{0}", value)
})

/** 内容搜索计数：扫描中显示已读 / 候选进度，完成后显示命中数 */
const searchCountText = computed(() => {
  if (mode.value !== "content" || !contentQuery.value) return ""
  if (searchError.value) return ""
  if (searchScanning.value) {
    return searchCandidateFiles.value > 0
      ? String(i18n.workspaceSearchScanningProgress ?? "")
        .replace("{0}", String(searchScannedFiles.value))
        .replace("{1}", String(searchCandidateFiles.value))
      : String(i18n.workspaceSearchScanning ?? "")
  }
  return String(i18n.workspaceSearchCount ?? "").replace("{0}", String(searchTotalMatches.value))
})

/** 内容搜索提示：结果被截断 / 文件数达到扫描上限 / 跳过了不可搜索的文件 */
const searchNotice = computed(() => {
  if (mode.value !== "content" || !contentQuery.value || searchError.value) return ""
  const parts: string[] = []
  if (searchTruncated.value) parts.push(String(i18n.workspaceSearchTruncated ?? ""))
  if (searchFileCapReached.value) {
    parts.push(
      String(i18n.workspaceSearchFileCap ?? "").replace("{0}", String(WORKSPACE_SEARCH_MAX_FILES)),
    )
  }
  if (searchSkippedFiles.value > 0) {
    parts.push(
      String(i18n.workspaceSearchSkipped ?? "").replace("{0}", String(searchSkippedFiles.value)),
    )
  }
  return parts.filter(Boolean).join(" · ")
})

/** 变更映射（相对路径 → 变更条目；角标数据源） */
const changeMap = computed(() => new Map(props.changes.map((f) => [f.path, f])))

/**
 * 可见文件的全部目录集合：只随文件列表 / 筛选词变化（展开、收起目录不会变）。
 * 传给 buildPathTreeRows 复用，避免每次展开/收起都重扫全部路径（2 万文件约 14ms）。
 * 筛选态（平铺列表）不构建目录树，直接返回空集：collectDirectoryPaths 在 2 万文件下
 * 实测约 30ms，若放在每个筛选键击上会明显掉帧，而平铺模式完全用不到它。
 */
const allDirs = computed(() => (
  query.value.trim() ? [] : collectDirectoryPaths(shownFiles.value)
))

/**
 * 拉平树行：
 * - 有筛选词 → 直接平铺命中文件（VS Code 搜索态行为：省掉满屏无关目录行，深层命中一眼可见）；
 * - 无筛选词 → 按用户展开集构建目录树，默认全部收起只渲染根层。
 * 筛选期间不触碰 expandedDirs，清空筛选后树态原样恢复。
 */
const rows = computed(() => {
  if (query.value.trim()) return buildFlatPathRows(shownFiles.value)
  return buildPathTreeRows(shownFiles.value, expandedDirs.value, 0, allDirs.value)
})

/**
 * 主区 props：模板里两处渲染 `<WorkspaceExplorerMain>`（脚本面板展开 / 收起两条分支），
 * 用同一份对象传入，避免 12 个属性重复两遍（改一个忘另一个）。
 */
const mainProps = computed(() => ({
  i18n,
  projectPath: projectPath.value,
  files: files.value,
  loading: loading.value,
  error: error.value,
  rows: rows.value,
  /** 平铺态（有筛选词）：树组件按完整路径渲染行名 */
  flat: query.value.trim().length > 0,
  expandedDirs: expandedDirs.value,
  selectedPath: selectedPath.value,
  reloadKey: reloadKey.value,
  query: query.value,
  changeMap: changeMap.value,
  mode: mode.value,
  searchResults: searchResults.value,
  searchScanning: searchScanning.value,
  searchError: searchError.value,
  searchQuery: contentQuery.value,
  focusLine: focusLine.value,
  focusColumn: focusColumn.value,
  focusKey: focusKey.value,
}))

// ── 打开时的默认预览目标（右侧不留空白）──
const LAST_FILE_KEY = "gitpush-workspace-explorer-last-file"

/**
 * 有文件后落一个预览目标：上次看过 > 根级 README > 保持空态；已有选中则完全不打扰。
 * 另外，后台校准若发现选中文件已从列表消失，需要重读一次预览让它显示真实的存在性状态；
 * 用户手动刷新已经会统一重读，所以这里跳过，避免同一操作读两遍文件。
 */
watch(files, (list) => {
  if (
    !manualRefresh
    && projectPath.value
    && selectedPath.value
    && !list.includes(selectedPath.value)
  ) {
    reloadKey.value++
  }
  if (selectedPath.value || list.length === 0) return
  const pick = pickInitialWorkspaceFile(list, safeSessionGet(LAST_FILE_KEY) ?? "")
  if (!pick) return
  selectedPath.value = pick
  // 目标在深层目录时展开父链，否则树上根本看不到选中项；
  // 合并进持久化的展开集（不要覆盖用户上次的展开结构）
  const dirs = collectDirectoryPaths([pick])
  if (dirs.length > 0) expandedDirs.value = new Set([...expandedDirs.value, ...dirs])
}, { immediate: true, flush: "sync" })

watch(selectedPath, (path) => {
  if (path) safeSessionSet(LAST_FILE_KEY, path)
})

/** 展开/收起目录（替换式更新保证 Set 变更可被响应式追踪） */
function toggleDir(path: string) {
  const next = new Set(expandedDirs.value)
  if (next.has(path)) next.delete(path)
  else next.add(path)
  expandedDirs.value = next
}

/** 全部收起 */
function collapseAll() {
  expandedDirs.value = new Set()
}

</script>
