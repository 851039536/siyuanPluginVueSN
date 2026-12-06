<!-- gitPush 提交搜索：按信息 / 作者 / 时间 / 代码内容（pickaxe）检索历史 -->
<template>
  <Dialog
    :visible="visible"
    :header="i18n.commitSearchTitle"
    size="medium"
    @update:visible="emit('update:visible', $event)"
  >
    <div class="gp-cs">
      <div class="gp-cs__form">
        <label class="gp-cs__field">
          <span>{{ i18n.commitSearchKeyword }}</span>
          <Input
            v-model="message"
            size="xsmall"
            clearable
            :placeholder="i18n.commitSearchKeyword"
            @keydown.enter="run"
          />
        </label>
        <label class="gp-cs__field">
          <span>{{ i18n.commitSearchAuthor }}</span>
          <Input
            v-model="author"
            size="xsmall"
            clearable
            :placeholder="i18n.commitSearchAuthor"
            @keydown.enter="run"
          />
        </label>
        <label class="gp-cs__field">
          <span>{{ i18n.commitSearchPickaxe }}</span>
          <Input
            v-model="pickaxe"
            size="xsmall"
            clearable
            :placeholder="i18n.commitSearchPickaxe"
            @keydown.enter="run"
          />
        </label>
        <label class="gp-cs__field">
          <span>{{ i18n.commitSearchSince }}</span>
          <Input
            v-model="since"
            size="xsmall"
            clearable
            placeholder="2026-01-01"
            @keydown.enter="run"
          />
        </label>
        <label class="gp-cs__field">
          <span>{{ i18n.commitSearchUntil }}</span>
          <Input
            v-model="until"
            size="xsmall"
            clearable
            :placeholder="i18n.commitSearchUntil"
            @keydown.enter="run"
          />
        </label>
        <Button
          variant="primary"
          size="xsmall"
          :loading="loading"
          @click="run"
        >
          {{ i18n.commitSearchRun }}
        </Button>
      </div>

      <div class="gp-cs__hint">
        {{ i18n.commitSearchHint }}
      </div>

      <div
        v-if="error"
        class="gp-cs__error"
        role="alert"
      >
        {{ error }}
      </div>
      <div
        v-else-if="loading"
        class="gp-cs__hint"
      >
        {{ i18n.loading }}
      </div>
      <template v-else-if="results.length">
        <div class="gp-cs__count">
          {{ i18n.commitSearchResult.replace("{0}", String(results.length)) }}
        </div>
        <ul class="gp-cs__list">
          <li
            v-for="entry in results"
            :key="entry.hash"
            :title="`${entry.hash}\n${entry.author} · ${entry.date}`"
          >
            <code>{{ entry.hash.slice(0, 7) }}</code>
            <span class="gp-cs__subject">{{ entry.message }}</span>
            <span class="gp-cs__meta">{{ entry.author }} · {{ relativeTime(entry.date, i18n) }}</span>
          </li>
        </ul>
        <div
          v-if="truncated"
          class="gp-cs__hint"
        >
          {{ i18n.commitSearchTruncated.replace("{0}", String(results.length)) }}
        </div>
      </template>
      <div
        v-else
        class="gp-cs__hint"
      >
        {{ i18n.commitSearchEmpty }}
      </div>
    </div>
    <template #footer>
      <div class="gp-cs__footer">
        <Button
          variant="ghost"
          size="small"
          @click="emit('update:visible', false)"
        >
          {{ i18n.close }}
        </Button>
      </div>
    </template>
  </Dialog>
</template>

<script setup lang="ts">
// 提交搜索弹窗：只读检索，结果用于浏览定位；搜索条件至少填一个（后端也会兜底拒绝空查询）。
import type { CommitLogEntry, GitProject } from "../../types"
import { ref } from "vue"
import { getErrorMessage } from "@/utils/stringUtils"
import { useCardServices } from "../../composables/useCardServices"
import { relativeTime, resolveValidPath } from "../../utils"
import Button from "@/components/Button.vue"
import Dialog from "@/components/Dialog.vue"
import Input from "@/components/Input.vue"

const props = defineProps<{
  visible: boolean
  project: GitProject
}>()

const emit = defineEmits<{
  "update:visible": [value: boolean]
}>()

const { services } = useCardServices(() => props.project)
const i18n = services.shared.i18n

const message = ref("")
const author = ref("")
const pickaxe = ref("")
const since = ref("")
const until = ref("")
const loading = ref(false)
const error = ref("")
const results = ref<CommitLogEntry[]>([])
const truncated = ref(false)

/** 请求序号：连续回车时只应用最后一次结果 */
let seq = 0

async function run() {
  const projectPath = resolveValidPath(props.project)
  if (!projectPath) {
    error.value = i18n.workspaceFilesNoPath
    return
  }
  const current = ++seq
  loading.value = true
  error.value = ""
  try {
    const result = await services.manager.searchCommits(projectPath, {
      message: message.value,
      author: author.value,
      pickaxe: pickaxe.value,
      since: since.value,
      until: until.value,
    })
    if (current !== seq) return
    results.value = result.commits
    truncated.value = result.truncated
  } catch (e) {
    if (current !== seq) return
    results.value = []
    truncated.value = false
    error.value = getErrorMessage(e) || String(e)
  } finally {
    if (current === seq) loading.value = false
  }
}
</script>

<style lang="scss">
@use "../../styles/CommitSearchDialog.scss";
</style>
