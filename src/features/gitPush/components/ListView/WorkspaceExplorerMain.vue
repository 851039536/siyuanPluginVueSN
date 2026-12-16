<!-- gitPush 工作区浏览器主区（路径/加载/读取失败/空态分流 + 左树右预览分栏，分栏宽度可拖动并跨挂载持久化） -->
<template>
  <!-- 空态："项目路径不可用" -->
  <EmptyState
    v-if="!projectPath"
    icon="mdi:folder-alert-outline"
    :text="i18n.workspaceFilesNoPath"
  />

  <!-- 空态："读取文件列表失败"（保留重试入口，按钮文案"刷新文件列表"） -->
  <EmptyState
    v-else-if="error && files.length === 0"
    icon="mdi:alert-outline"
    :text="`${i18n.workspaceFilesLoadFailed}: ${error}`"
  >
    <template #action>
      <Button
        variant="ghost"
        size="xsmall"
        icon="refresh"
        @click="emit('refresh')"
      >
        {{ i18n.workspaceFilesRefresh }}
      </Button>
    </template>
  </EmptyState>

  <!-- 加载态："加载中..." -->
  <EmptyState
    v-else-if="loading && files.length === 0"
    icon="mdi:loading"
    spin
    :text="i18n.loading"
  />

  <!-- 左右分栏：文件树 + 预览（分隔条可拖动调整宽度，方向键亦可微调） -->
  <div
    v-else
    class="we-split"
  >
    <Splitter
      class="we-splitter"
      layout="horizontal"
      :gutter-size="8"
      state-key="gitpush-workspace-explorer-split"
      state-storage="local"
    >
      <SplitterPanel
        :size="38"
        :min-size="20"
        :max-size="70"
      >
        <div class="we-tree-pane">
          <WorkspaceSearchPanel
            v-if="mode === 'content'"
            :i18n="i18n"
            :results="searchResults"
            :scanning="searchScanning"
            :error="searchError"
            :query="searchQuery"
            @open="(path, line, column) => emit('searchOpen', path, line, column)"
          />
          <template v-else>
            <!-- 空态："工作区没有文件" / 筛选无命中："没有匹配的文件" -->
            <EmptyState
              v-if="rows.length === 0"
              icon="mdi:file-find-outline"
              :text="query.trim() ? i18n.workspaceFilesEmptyFiltered : i18n.workspaceFilesEmpty"
            />
            <WorkspaceFileTree
              v-else
              :i18n="i18n"
              :project-path="projectPath"
              :rows="rows"
              :flat="flat"
              :expanded-dirs="expandedDirs"
              :selected-path="selectedPath"
              :query="query"
              :change-map="changeMap"
              @select="emit('select', $event)"
              @toggle-dir="emit('toggleDir', $event)"
              @open-changes="emit('openChanges', $event)"
            />
          </template>
        </div>
      </SplitterPanel>
      <SplitterPanel :size="62" :min-size="30">
        <WorkspaceFilePreview
          :i18n="i18n"
          :project-path="projectPath"
          :file-path="selectedPath"
          :reload-key="reloadKey"
          :focus-line="focusLine"
          :focus-column="focusColumn"
          :focus-key="focusKey"
          @navigate="emit('navigate', $event)"
          @history="emit('history', $event)"
        />
      </SplitterPanel>
    </Splitter>
  </div>
</template>

<script setup lang="ts">
// gitPush 工作区浏览器主区（纯展示 + 本地动作转发：数据抓取与树行构建都在编排层）
import type { FileChange } from "../../types"
import type { PathTreeRow } from "../../utils"
import type { WorkspaceSearchFileResult } from "../../utils/workspaceSearch"
import Button from "@/components/Button.vue"
import Splitter from "@/components/Splitter.vue"
import SplitterPanel from "@/components/SplitterPanel.vue"
import EmptyState from "../common/EmptyState.vue"
import WorkspaceFilePreview from "./WorkspaceFilePreview.vue"
import WorkspaceFileTree from "./WorkspaceFileTree.vue"
import WorkspaceSearchPanel from "./WorkspaceSearchPanel.vue"

defineProps<{
  i18n: Record<string, any>
  /** 当前设备有效路径（空串 = 本项目在本机不可用） */
  projectPath: string
  /** 已拉取的文件相对路径列表（仅用于判断是否首次加载 / 读取失败） */
  files: readonly string[]
  loading: boolean
  /** 读取失败原因（空串 = 无错误） */
  error: string
  /** 拉平后的树行（`buildPathTreeRows` / `buildFlatPathRows` 产物） */
  rows: PathTreeRow[]
  /** 平铺态（有筛选词）：文件行显示完整相对路径而非 basename */
  flat: boolean
  /** 已展开目录集合 */
  expandedDirs: ReadonlySet<string>
  /** 当前预览的文件相对路径 */
  selectedPath: string
  /** 外部刷新序号（工具栏「刷新文件列表」后递增，触发预览重读磁盘） */
  reloadKey: number
  /** 当前筛选词（仅用于文件名高亮） */
  query: string
  /** 变更文件映射（用于树行角标） */
  changeMap: Map<string, FileChange>
  /** 左栏模式：文件树 / 内容搜索结果 */
  mode: "files" | "content"
  searchResults: WorkspaceSearchFileResult[]
  searchScanning: boolean
  searchError: string
  searchQuery: string
  /** 搜索定位目标行（0 = 不定位） */
  focusLine: number
  focusColumn: number
  /** 同一行重复点击时递增，触发重新定位 */
  focusKey: number
}>()

const emit = defineEmits<{
  select: [path: string]
  toggleDir: [path: string]
  openChanges: [path: string]
  /** Markdown 内点站内相对链接：切到该文件预览（由上层改 selectedPath） */
  navigate: [path: string]
  /** 查看文件历史与逐行归属（弹窗由上层承载） */
  history: [path: string]
  refresh: []
  /** 打开搜索结果：路径 + 行号（1-based）+ 列号（1-based） */
  searchOpen: [path: string, line: number, column: number]
}>()
</script>
