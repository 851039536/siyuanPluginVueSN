<!-- gitPush 工作区内容搜索结果（按文件分组；点结果请求预览定位到行） -->
<template>
  <div class="we-search-pane">
    <EmptyState
      v-if="error"
      icon="mdi:alert-circle-outline"
      :text="error"
    />
    <EmptyState
      v-else-if="!query"
      icon="mdi:file-search-outline"
      :text="i18n.workspaceSearchHint"
    />
    <EmptyState
      v-else-if="scanning && results.length === 0"
      icon="mdi:loading"
      spin
      :text="i18n.workspaceSearchScanning"
    />
    <EmptyState
      v-else-if="results.length === 0"
      icon="mdi:file-find-outline"
      :text="i18n.workspaceSearchEmpty"
    />
    <template v-else>
      <div
        v-for="file in results"
        :key="file.path"
        class="we-search-group"
      >
        <button
          type="button"
          class="we-search-file"
          :title="file.path"
          @click="openFirst(file)"
        >
          <Icon
            :icon="workspaceFileIcon(file.path)"
            height="12"
            class="we-search-file-icon"
          />
          <span class="we-search-file-path">{{ file.path }}</span>
          <span class="we-search-file-count">{{ file.matches.length }}</span>
        </button>
        <button
          v-for="match in file.matches"
          :key="`${match.line}:${match.column}`"
          type="button"
          class="we-search-match"
          :title="`${file.path}:${match.line}:${match.column}`"
          @click="emit('open', file.path, match.line, match.column)"
        >
          <span class="we-search-line">{{ match.line }}</span>
          <span class="we-search-snippet">
            <span>{{ match.snippet.slice(0, match.start) }}</span>
            <mark class="we-search-hit">{{ match.snippet.slice(match.start, match.start + match.length) }}</mark>
            <span>{{ match.snippet.slice(match.start + match.length) }}</span>
          </span>
        </button>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
// gitPush 工作区内容搜索结果（纯展示：匹配与行号来自 useWorkspaceSearch，点击只上报定位目标）
import { Icon } from "@iconify/vue"
import type { WorkspaceSearchFileResult } from "../../utils/workspaceSearch"
import { workspaceFileIcon } from "../../utils/workspaceFile"
import EmptyState from "../common/EmptyState.vue"

defineProps<{
  i18n: Record<string, any>
  results: WorkspaceSearchFileResult[]
  scanning: boolean
  error: string
  query: string
}>()

const emit = defineEmits<{
  open: [path: string, line: number, column: number]
}>()

/** 点文件标题：定位到该文件的第一处命中 */
function openFirst(file: WorkspaceSearchFileResult): void {
  const first = file.matches[0]
  if (!first) return
  emit("open", file.path, first.line, first.column)
}
</script>
