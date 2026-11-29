<!-- 仓库链接 + Git 远程合并区块：一行一个平台，「手填链接」与「实测远程」两个位置共用一套增删改交互 -->
<template>
  <div class="gp-rl">
    <div
      v-if="rows.length"
      class="gp-rl-list"
    >
      <div
        v-for="row in rows"
        :key="row.key"
        class="gp-rl-row"
      >
        <div class="gp-rl-head">
          <Icon
            v-if="row.icon"
            :icon="row.icon"
            height="12"
          />
          <span class="gp-rl-name">{{ row.name }}</span>
        </div>
        <div class="gp-rl-cells">
          <!-- 位置一：手填链接（随项目持久化；非平台远程没有这个位置） -->
          <div class="gp-rl-cell">
            <span class="gp-rl-cell-label">{{ i18n.remoteLinkTagLink }}</span>
            <template v-if="row.kind === 'platform'">
              <!-- 编辑态（新增与修改共用）：保存成功才收起，失败保留输入并展示错误 -->
              <template v-if="isEditing(row, 'link')">
                <Input
                  v-model="editUrl"
                  size="xsmall"
                  class="gp-rl-input"
                  :placeholder="i18n.repoUrlPlaceholder"
                  @keydown.enter="submitEdit"
                  @keydown.escape="cancelEdit"
                />
                <button
                  class="vp-btn vp-btn--primary vp-btn--xs"
                  :disabled="submitting"
                  @click="submitEdit"
                >
                  {{ i18n.save }}
                </button>
                <button
                  class="vp-btn vp-btn--ghost vp-btn--xs"
                  @click="cancelEdit"
                >
                  {{ i18n.cancel }}
                </button>
              </template>
              <template v-else-if="row.link">
                <span
                  class="gp-rl-value"
                  :title="row.link.url"
                >{{ row.link.url }}</span>
                <span class="gp-rl-actions">
                  <!-- 复制链接 -->
                  <button
                    class="vp-btn vp-btn--ghost vp-btn--xs"
                    :title="i18n.copyRepoLink"
                    @click="onLinkCopy(row.platform)"
                  >
                    <Icon
                      icon="mdi:content-copy"
                      height="10"
                    />
                  </button>
                  <!-- 下载并克隆（选目录 → manager.cloneRepoToProject → 日志 → 并入路径行） -->
                  <button
                    class="vp-btn vp-btn--ghost vp-btn--xs"
                    :title="i18n.downloadRepo"
                    :disabled="cloning || downloadingKey === row.key"
                    @click="submitDownload(row)"
                  >
                    <Icon
                      :icon="downloadingKey === row.key ? 'mdi:loading' : 'mdi:download-outline'"
                      :class="{ 'gp-spin': downloadingKey === row.key }"
                      height="10"
                    />
                  </button>
                  <!-- 编辑链接 -->
                  <button
                    class="vp-btn vp-btn--ghost vp-btn--xs"
                    :title="i18n.edit"
                    @click="startEdit(row, 'link', false)"
                  >
                    <Icon
                      icon="mdi:pencil-outline"
                      height="10"
                    />
                  </button>
                  <!-- 删除链接 -->
                  <button
                    class="vp-btn vp-btn--ghost vp-btn--xs gp-btn-danger"
                    :title="i18n.delete"
                    @click="onLinkRemove(row.platform)"
                  >
                    <Icon
                      icon="mdi:delete-outline"
                      height="10"
                    />
                  </button>
                </span>
              </template>
              <template v-else>
                <span class="gp-rl-none">{{ i18n.remoteLinkNotConfigured }}</span>
                <button
                  class="vp-btn vp-btn--ghost vp-btn--xs"
                  :title="i18n.remoteLinkAddLink"
                  @click="startEdit(row, 'link', true)"
                >
                  <Icon
                    icon="mdi:plus"
                    height="10"
                  />
                </button>
              </template>
            </template>
            <span
              v-else
              class="gp-rl-none gp-rl-none--na"
              :title="i18n.remoteLinkExtraNote"
            >—</span>
          </div>
          <!-- 位置二：.git/config 实测远程（增删改直接作用于本地仓库） -->
          <div class="gp-rl-cell">
            <span class="gp-rl-cell-label">{{ i18n.remoteLinkTagRemote }}</span>
            <template v-if="isEditing(row, 'remote')">
              <!-- 新增远程时远程名可改（留空则用平台名），编辑时只改 URL -->
              <Input
                v-if="editing?.isAdd"
                v-model="editName"
                size="xsmall"
                class="gp-rl-name-input"
                :placeholder="i18n.remoteNamePlaceholder"
                @keydown.enter="submitEdit"
                @keydown.escape="cancelEdit"
              />
              <Input
                v-model="editUrl"
                size="xsmall"
                class="gp-rl-input"
                :placeholder="i18n.remoteUrlPlaceholder"
                @keydown.enter="submitEdit"
                @keydown.escape="cancelEdit"
              />
              <button
                class="vp-btn vp-btn--primary vp-btn--xs"
                :disabled="submitting"
                @click="submitEdit"
              >
                {{ i18n.save }}
              </button>
              <button
                class="vp-btn vp-btn--ghost vp-btn--xs"
                @click="cancelEdit"
              >
                {{ i18n.cancel }}
              </button>
            </template>
            <template v-else-if="row.remote">
              <!-- 远程名（可能与平台名不同，如 origin） -->
              <span class="gp-rl-remote-name">{{ row.remote.name }}</span>
              <span
                class="gp-rl-value"
                :title="row.remote.url"
              >{{ row.remote.url }}</span>
              <span class="gp-rl-actions">
                <!-- 复制远程地址 -->
                <button
                  class="vp-btn vp-btn--ghost vp-btn--xs"
                  :title="i18n.remoteLinkCopyRemote"
                  @click="onRemoteCopy(row.remote.name)"
                >
                  <Icon
                    icon="mdi:content-copy"
                    height="10"
                  />
                </button>
                <!-- 编辑远程 URL -->
                <button
                  class="vp-btn vp-btn--ghost vp-btn--xs"
                  :title="i18n.edit"
                  @click="startEdit(row, 'remote', false)"
                >
                  <Icon
                    icon="mdi:pencil-outline"
                    height="10"
                  />
                </button>
                <!-- 删除远程（等价 git remote remove） -->
                <button
                  class="vp-btn vp-btn--ghost vp-btn--xs gp-btn-danger"
                  :title="i18n.delete"
                  @click="onRemoteRemove(row.remote.name)"
                >
                  <Icon
                    icon="mdi:delete-outline"
                    height="10"
                  />
                </button>
              </span>
            </template>
            <template v-else>
              <span class="gp-rl-none">{{ i18n.remoteLinkNotConfigured }}</span>
              <button
                class="vp-btn vp-btn--ghost vp-btn--xs"
                :title="i18n.remoteLinkAddRemote"
                @click="startEdit(row, 'remote', true)"
              >
                <Icon
                  icon="mdi:plus"
                  height="10"
                />
              </button>
            </template>
          </div>
        </div>
      </div>
    </div>
    <!-- 空态：两块都为空时只有这一处提示 -->
    <div
      v-else
      class="gp-rl-empty"
    >
      {{ i18n.remoteLinksEmpty }}
    </div>

    <!-- 添加行：选平台后按模式补链接或补远程（两种都加满后整行隐藏） -->
    <div
      v-if="hasAnyAddOption"
      class="gp-rl-add"
    >
      <div class="gp-rl-add-mode">
        <button
          class="gp-toggle-chip"
          :class="{ active: addMode === 'link' }"
          :disabled="linkAddOptions.length === 0"
          :title="linkAddOptions.length ? i18n.remoteLinkAddLink : i18n.remoteLinkAllLinksConfigured"
          @click="switchAddMode('link')"
        >
          {{ i18n.remoteLinkTagLink }}
        </button>
        <button
          class="gp-toggle-chip"
          :class="{ active: addMode === 'remote' }"
          :disabled="remoteAddOptions.length === 0"
          :title="remoteAddOptions.length ? i18n.remoteLinkAddRemote : i18n.remoteLinkAllRemotesConfigured"
          @click="switchAddMode('remote')"
        >
          {{ i18n.remoteLinkTagRemote }}
        </button>
      </div>
      <Select
        v-model="addPlatform"
        size="xsmall"
        class="gp-rl-add-platform"
        :options="currentAddOptions"
        :placeholder="i18n.selectPlatform"
      />
      <Input
        v-if="addMode === 'remote'"
        v-model="addName"
        size="xsmall"
        class="gp-rl-add-name"
        :placeholder="i18n.remoteNamePlaceholder"
        @keydown.enter="submitAdd"
      />
      <Input
        v-model="addUrl"
        size="xsmall"
        class="gp-rl-input"
        :placeholder="addMode === 'link' ? i18n.repoUrlPlaceholder : i18n.remoteUrlPlaceholder"
        @keydown.enter="submitAdd"
      />
      <button
        class="vp-btn vp-btn--primary vp-btn--xs"
        :disabled="!addPlatform || !addUrl.trim() || submitting"
        @click="submitAdd"
      >
        {{ i18n.add }}
      </button>
    </div>

    <!-- 两套错误合并到一处：按出现先后排序，互不覆盖 -->
    <div
      v-if="errorLines.length"
      class="gp-error gp-rl-error"
    >
      <div
        v-for="line in errorLines"
        :key="line"
      >
        {{ line }}
      </div>
    </div>

    <!-- 克隆日志（下载入口就在上面的链接位置里，日志必须紧跟可见） -->
    <CloneLogPanel
      :lines="cloneLogLines"
      :running="cloneLogRunning"
      :i18n="i18n"
      @clear="onCloneLogClear"
    />
  </div>
</template>

<script setup lang="ts">
// 合并区块容器：只组合 useRepoLinks / useProjectRemotes 的输出（两个 composable 本身不改，
// 因为「手填链接随项目同步」与「远程读写 .git/config」的持久化语义不同，硬并会串味）
import type { SelectOption } from "@/components/Select.vue"
import type { RemoteLinkRowView } from "../../utils/remoteLinkRows"
import type { RemoteRowItem } from "./EditableRemoteList.vue"
import { Icon } from "@iconify/vue"
import {
  computed,
  onUnmounted,
  ref,
  watch,
} from "vue"
import Input from "@/components/Input.vue"
import Select from "@/components/Select.vue"
import { buildRemoteLinkRows } from "../../utils/remoteLinkRows"
import CloneLogPanel from "./CloneLogPanel.vue"

/** 位置类型：手填链接 / 实测远程 */
type CellSide = "link" | "remote"

const props = defineProps<{
  /** useRepoLinks.rows —— 已配置的手填链接 */
  linkRows: RemoteRowItem[]
  /** useProjectRemotes.rows —— .git/config 实测远程 */
  remoteRows: RemoteRowItem[]
  /** useRepoLinks.addOptions —— 尚未配置链接的平台 */
  linkAddOptions: SelectOption[]
  /** useProjectRemotes.addOptions —— 尚未添加远程的平台 */
  remoteAddOptions: SelectOption[]
  /** useRepoLinks.error —— 链接侧错误 */
  linkError: string
  /** useProjectRemotes.error —— 远程侧错误 */
  remoteError: string
  /** 克隆进行中（禁用下载按钮，避免并发克隆） */
  cloning: boolean
  i18n: Record<string, any>
  /** 克隆日志行（useCloneLog.lines） */
  cloneLogLines: string[]
  /** 克隆是否进行中（useCloneLog.running） */
  cloneLogRunning: boolean
  /** 异步操作回调（camelCase 事件绑定，返回是否成功，成功后组件自行收敛输入态） */
  onLinkAdd: (platform: string, url: string) => Promise<boolean>
  onLinkSave: (platform: string, url: string) => Promise<boolean>
  onLinkRemove: (platform: string) => Promise<boolean>
  onLinkCopy: (platform: string) => void
  /** 下载并克隆，仅链接位置提供 */
  onDownload: (platform: string) => Promise<boolean>
  onRemoteAdd: (name: string, url: string) => Promise<boolean>
  onRemoteSave: (name: string, url: string) => Promise<boolean>
  onRemoteRemove: (name: string) => Promise<boolean>
  onRemoteCopy: (name: string) => void
  onCloneLogClear: () => void
}>()

// ── 行合并（视图层配对，两个数据源各自即时持久化） ──
const rows = computed<RemoteLinkRowView[]>(() => buildRemoteLinkRows(props.linkRows, props.remoteRows))

/** 组件卸载后跳过异步回调的状态写入，避免克隆/保存等操作污染已卸载实例 */
let disposed = false
onUnmounted(() => {
  disposed = true
})

// ── 行内编辑 / 添加（两种位置共用一套状态机） ──
const editing = ref<{ row: RemoteLinkRowView, side: CellSide, isAdd: boolean } | null>(null)
const editUrl = ref("")
/** 远程名（仅「新增远程」时需要；编辑已有远程只改 URL） */
const editName = ref("")
const submitting = ref(false)
/** 正在下载（克隆）的行 key（驱动转圈图标与禁用态） */
const downloadingKey = ref("")

function isEditing(row: RemoteLinkRowView, side: CellSide): boolean {
  return editing.value?.row.key === row.key && editing.value.side === side
}

function startEdit(row: RemoteLinkRowView, side: CellSide, isAdd: boolean): void {
  editing.value = { row, side, isAdd }
  editUrl.value = side === "link" ? (row.link?.url ?? "") : (row.remote?.url ?? "")
  editName.value = side === "remote" ? (row.remote?.name ?? row.platform) : ""
}

function cancelEdit(): void {
  editing.value = null
}

async function submitEdit(): Promise<void> {
  const current = editing.value
  if (!current || submitting.value) {
    return
  }
  const url = editUrl.value.trim()
  // 空 URL 不当作修改（删除走删除按钮），避免把「清空输入」误判成删链接
  if (!url) {
    return
  }
  const side = current.side
  const platform = current.row.platform
  const remoteName = current.row.remote?.name ?? ""
  submitting.value = true
  try {
    let ok = false
    if (side === "link") {
      ok = current.isAdd ? await props.onLinkAdd(platform, url) : await props.onLinkSave(platform, url)
    } else if (current.isAdd) {
      // 新增远程：远程名留空时回退平台名（与旧版「平台下拉即远程名」的行为一致）
      const name = editName.value.trim() || platform
      ok = await props.onRemoteAdd(name, url)
    } else {
      ok = await props.onRemoteSave(remoteName, url)
    }
    if (ok && !disposed) {
      editing.value = null
    }
  } finally {
    if (!disposed) {
      submitting.value = false
    }
  }
}

async function submitDownload(row: RemoteLinkRowView): Promise<void> {
  if (downloadingKey.value || props.cloning || row.kind !== "platform") {
    return
  }
  downloadingKey.value = row.key
  try {
    await props.onDownload(row.platform)
  } finally {
    if (!disposed) {
      downloadingKey.value = ""
    }
  }
}

// ── 添加行（链接 / 远程两种模式，仍是同一套「选平台 + 填 URL + 添加」） ──
const addMode = ref<CellSide>("link")
const addPlatform = ref("")
const addName = ref("")
const addUrl = ref("")

const currentAddOptions = computed<SelectOption[]>(() =>
  addMode.value === "link" ? props.linkAddOptions : props.remoteAddOptions,
)

const hasAnyAddOption = computed(() => props.linkAddOptions.length > 0 || props.remoteAddOptions.length > 0)

/** 当前模式无候选、另一模式还有候选时自动切走，避免添加行卡在一个空下拉上 */
function syncAddSelection(): void {
  if (addMode.value === "link" && props.linkAddOptions.length === 0 && props.remoteAddOptions.length > 0) {
    addMode.value = "remote"
  } else if (addMode.value === "remote" && props.remoteAddOptions.length === 0 && props.linkAddOptions.length > 0) {
    addMode.value = "link"
  }
  const options = currentAddOptions.value
  if (!options.some((o) => String(o.value) === addPlatform.value)) {
    addPlatform.value = String(options[0]?.value ?? "")
  }
}

// 候选随持久化变化（刚加过的平台会从选项里消失），选中项必须跟着收敛
watch([addMode, () => props.linkAddOptions, () => props.remoteAddOptions], syncAddSelection, { immediate: true, deep: true })

function switchAddMode(mode: CellSide): void {
  if (mode === "link" && props.linkAddOptions.length === 0) {
    return
  }
  if (mode === "remote" && props.remoteAddOptions.length === 0) {
    return
  }
  addMode.value = mode
}

async function submitAdd(): Promise<void> {
  const platform = addPlatform.value
  const url = addUrl.value.trim()
  if (!platform || !url || submitting.value) {
    return
  }
  submitting.value = true
  try {
    const ok = addMode.value === "link"
      ? await props.onLinkAdd(platform, url)
      : await props.onRemoteAdd(addName.value.trim() || platform, url)
    // 成功才清空输入，失败保留以便修正后重试
    if (ok && !disposed) {
      addUrl.value = ""
      addName.value = ""
    }
  } finally {
    if (!disposed) {
      submitting.value = false
    }
  }
}

// ── 两套错误合并展示：按「谁先变成非空」排序（错误清零后序号失效，下次重新计） ──
const errorSeq = ref<{ link: number, remote: number }>({ link: 0, remote: 0 })
let errorCounter = 0

function trackError(kind: CellSide, text: string): void {
  if (!text) {
    errorSeq.value[kind] = 0
    return
  }
  if (!errorSeq.value[kind]) {
    errorSeq.value[kind] = ++errorCounter
  }
}

watch(() => props.linkError, (text) => trackError("link", text), { immediate: true })
watch(() => props.remoteError, (text) => trackError("remote", text), { immediate: true })

/** 合并后的错误行：先出现的先显示，两条都在就两条都显示 */
const errorLines = computed<string[]>(() => {
  const entries: { text: string, seq: number }[] = []
  if (props.linkError) {
    entries.push({ text: props.linkError, seq: errorSeq.value.link || Number.MAX_SAFE_INTEGER })
  }
  if (props.remoteError) {
    entries.push({ text: props.remoteError, seq: errorSeq.value.remote || Number.MAX_SAFE_INTEGER })
  }
  return entries.sort((a, b) => a.seq - b.seq).map((e) => e.text)
})
</script>

<style lang="scss">
@use "../../styles/RemoteLinkList.scss";
@use "../../styles/index.scss";
</style>
