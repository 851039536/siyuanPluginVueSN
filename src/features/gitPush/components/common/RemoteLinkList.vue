<!-- 仓库链接 + Git 远程合并区块：一行一个平台、一个地址输入格，链接写入时按需自动配置远程 -->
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
          <!-- 远程状态徽标：已配置 / 地址不一致 / 仅链接（链接已存但还没写进 .git/config） -->
          <span
            v-if="row.remote"
            class="gp-rl-badge"
            :class="{ 'gp-rl-badge--warn': isMismatch(row) }"
            :title="row.remote.url"
          >{{ isMismatch(row) ? i18n.remoteLinkUrlMismatch : `${i18n.remoteLinkTagRemote} ${row.remote.name}` }}</span>
          <span
            v-else-if="row.link"
            class="gp-rl-badge"
            :title="i18n.remoteLinkLinkOnlyHint"
          >{{ i18n.remoteLinkNoRemote }}</span>
        </div>

        <div class="gp-rl-cells">
          <div class="gp-rl-cell">
            <span class="gp-rl-cell-label">{{ i18n.remoteLinkTagLink }}</span>
            <!-- 编辑态（新增与修改共用）：保存成功才收起，失败保留输入并展示错误 -->
            <template v-if="isEditing(row)">
              <Input
                v-model="editUrl"
                size="xsmall"
                class="gp-rl-input"
                :placeholder="row.kind === 'platform' ? i18n.repoUrlPlaceholder : i18n.remoteUrlPlaceholder"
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
            <template v-else-if="rowUrl(row)">
              <span
                class="gp-rl-value"
                :title="rowUrl(row)"
              >{{ rowUrl(row) }}</span>
              <span class="gp-rl-actions">
                <!-- 复制地址（链接优先，回调按位置分派） -->
                <button
                  class="vp-btn vp-btn--ghost vp-btn--xs"
                  :title="row.link ? i18n.copyRepoLink : i18n.remoteLinkCopyRemote"
                  @click="copyRow(row)"
                >
                  <Icon
                    icon="mdi:content-copy"
                    height="10"
                  />
                </button>
                <!-- 下载并克隆（仅链接位置：远程没有「该从哪下」的语义） -->
                <button
                  v-if="row.link"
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
                <!-- 编辑链接（平台行才有链接；extra 行只能改远程） -->
                <button
                  class="vp-btn vp-btn--ghost vp-btn--xs"
                  :title="i18n.edit"
                  @click="startEdit(row, false)"
                >
                  <Icon
                    icon="mdi:pencil-outline"
                    height="10"
                  />
                </button>
                <!-- 仅链接：链接已就绪但 .git/config 里还没有 → 显式按钮（不再只用图标，避免用户以为已配置好） -->
                <button
                  v-if="row.link && !row.remote"
                  class="vp-btn vp-btn--primary vp-btn--xs"
                  :title="i18n.remoteLinkConfigRemoteHint"
                  :disabled="submitting"
                  @click="configRemoteOfRow(row)"
                >
                  {{ i18n.remoteLinkConfigRemote }}
                </button>
                <!-- 地址不一致：不自动覆盖，交用户显式按链接更新 -->
                <button
                  v-if="isMismatch(row)"
                  class="vp-btn vp-btn--ghost vp-btn--xs"
                  :title="i18n.remoteLinkUpdateRemote"
                  :disabled="submitting"
                  @click="updateRemoteFromLink(row)"
                >
                  <Icon
                    icon="mdi:sync"
                    height="10"
                  />
                </button>
                <!-- 删除链接（平台行；远程保留，删除远程走右侧独立按钮） -->
                <button
                  v-if="row.link"
                  class="vp-btn vp-btn--ghost vp-btn--xs gp-btn-danger"
                  :title="i18n.delete"
                  @click="onLinkRemove(row.platform)"
                >
                  <Icon
                    icon="mdi:delete-outline"
                    height="10"
                  />
                </button>
                <!-- 删除远程（等价 git remote remove） -->
                <button
                  v-if="row.remote"
                  class="vp-btn vp-btn--ghost vp-btn--xs gp-btn-danger"
                  :title="`${i18n.delete} · ${i18n.remoteLinkTagRemote} ${row.remote.name}`"
                  @click="onRemoteRemove(row.remote.name)"
                >
                  <Icon
                    icon="mdi:source-branch-remove"
                    height="10"
                  />
                </button>
              </span>
            </template>
            <template v-else>
              <span class="gp-rl-none">{{ i18n.remoteLinkNotConfigured }}</span>
              <button
                v-if="row.kind === 'platform'"
                class="vp-btn vp-btn--ghost vp-btn--xs"
                :title="i18n.remoteLinkAddLink"
                @click="startEdit(row, true)"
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
    <!-- 空态：两侧都为空时只有这一处提示 -->
    <div
      v-else
      class="gp-rl-empty"
    >
      {{ i18n.remoteLinksEmpty }}
    </div>

    <!-- 自动配置开关：默认开，关掉后只存链接、不动 .git/config -->
    <label
      v-if="hasAnyAddOption || rows.length"
      class="gp-rl-auto"
    >
      <input
        v-model="autoConfig"
        type="checkbox"
      >
      <span>{{ i18n.remoteLinkAutoConfig }}</span>
    </label>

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

    <!-- 两套错误 + 自动配置提示合并到一处：按出现先后排序，互不覆盖 -->
    <div
      v-if="noticeLines.length"
      class="gp-error gp-rl-error"
    >
      <div
        v-for="line in noticeLines"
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
// 合并区块容器：一个行内地址同时代表「手填链接」与「Git 远程」两个数据源，
// 写远程只在链接写入成功后按 planRemoteConfig 的决策执行（绝不覆盖已指向别处的同名远程）
import type { SelectOption } from "@/components/Select.vue"
import type { RemoteLinkRowView, RemoteLinkSlot } from "../../utils/remoteLinkRows"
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
import { buildRemoteLinkRows, isRemoteUrlMismatch, planRowRemoteWrite } from "../../utils/remoteLinkRows"
import CloneLogPanel from "./CloneLogPanel.vue"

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

/** 行内展示的地址：手填链接优先，没有链接时退回实测远程（历史项目只有远程） */
function rowUrl(row: RemoteLinkRowView): string {
  return row.link?.url ?? row.remote?.url ?? ""
}

/** 两个位置都非空且指向不同仓库 */
function isMismatch(row: RemoteLinkRowView): boolean {
  return !!row.link && !!row.remote && isRemoteUrlMismatch(row.link.url, row.remote.url)
}

/** 组件卸载后跳过异步回调的状态写入，避免克隆/保存等操作污染已卸载实例 */
let disposed = false
onUnmounted(() => {
  disposed = true
})

// ── 行内编辑 / 添加（地址格共用一套状态机） ──
const editing = ref<{ row: RemoteLinkRowView, isAdd: boolean } | null>(null)
const editUrl = ref("")
const submitting = ref(false)
/** 正在下载（克隆）的行 key（驱动转圈图标与禁用态） */
const downloadingKey = ref("")
/** 添加链接时是否同时写 .git/config（默认开；关掉后只存链接） */
const autoConfig = ref(true)
/** 自动配置的人话提示（冲突时说明「为什么没写」） */
const configHint = ref("")

function isEditing(row: RemoteLinkRowView): boolean {
  return editing.value?.row.key === row.key
}

function startEdit(row: RemoteLinkRowView, isAdd: boolean): void {
  // extra 行没有链接位置（链接是平台概念），只允许改远程地址
  editing.value = { row, isAdd }
  editUrl.value = rowUrl(row)
}

function cancelEdit(): void {
  editing.value = null
}

/**
 * 把本行地址落到 .git/config（编辑本行地址与「配置远程」按钮共用同一套决策）。
 *
 * 关键点：本行已有配对远程时**直接改写那条远程**——用户改的就是这一行显示的地址，
 * 这也是旧版「远程」单元格的编辑语义（重构合并成一行后一度丢失，表现为「远程配置不了」）。
 * 只有本行还没有远程时才走「自动配置」开关与同名冲突判定（那两条只约束**新增**）。
 */
async function applyRemoteConfig(platform: string, url: string, pairedRemote: RemoteLinkSlot | null): Promise<void> {
  configHint.value = ""
  const plan = planRowRemoteWrite(pairedRemote, props.remoteRows, platform, url)
  if (plan.action === "none") {
    return
  }
  if (plan.action === "update") {
    await props.onRemoteSave(plan.name, url)
    return
  }
  if (!autoConfig.value) {
    configHint.value = String(props.i18n.remoteLinkAutoConfigOff)
    return
  }
  if (plan.action === "conflict") {
    configHint.value = String(props.i18n.remoteLinkRemoteConflict).replace("{0}", plan.name)
    return
  }
  await props.onRemoteAdd(plan.name, url)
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
  const row = current.row
  submitting.value = true
  try {
    let ok = false
    if (row.kind === "platform") {
      ok = current.isAdd ? await props.onLinkAdd(row.platform, url) : await props.onLinkSave(row.platform, url)
    } else if (row.remote) {
      ok = await props.onRemoteSave(row.remote.name, url)
    }
    if (ok && !disposed) {
      editing.value = null
      if (row.kind === "platform") {
        await applyRemoteConfig(row.platform, url, row.remote)
      }
    }
  } finally {
    if (!disposed) {
      submitting.value = false
    }
  }
}

/** 行内「配置远程」：链接已经有，只是 .git/config 里还没有 */
async function configRemoteOfRow(row: RemoteLinkRowView): Promise<void> {
  const url = row.link?.url ?? ""
  if (!url || submitting.value) {
    return
  }
  submitting.value = true
  try {
    await applyRemoteConfig(row.platform, url, row.remote)
  } finally {
    if (!disposed) {
      submitting.value = false
    }
  }
}

/** 地址不一致时的显式覆盖（用户点了才写） */
async function updateRemoteFromLink(row: RemoteLinkRowView): Promise<void> {
  const url = row.link?.url ?? ""
  const name = row.remote?.name ?? ""
  if (!url || !name || submitting.value) {
    return
  }
  submitting.value = true
  try {
    await props.onRemoteSave(name, url)
  } finally {
    if (!disposed) {
      submitting.value = false
    }
  }
}

function copyRow(row: RemoteLinkRowView): void {
  if (row.link) {
    props.onLinkCopy(row.platform)
    return
  }
  if (row.remote) {
    props.onRemoteCopy(row.remote.name)
  }
}

async function submitDownload(row: RemoteLinkRowView): Promise<void> {
  if (downloadingKey.value || props.cloning || row.kind !== "platform" || !row.link) {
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
const addMode = ref<"link" | "remote">("link")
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

function switchAddMode(mode: "link" | "remote"): void {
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
      if (addMode.value === "link") {
        // 该平台可能已有「只有远程、没有链接」的行：接手那条远程，避免再新建一条重复远程
        const paired = rows.value.find((r) => r.kind === "platform" && r.platform === platform)?.remote ?? null
        await applyRemoteConfig(platform, url, paired)
      }
    }
  } finally {
    if (!disposed) {
      submitting.value = false
    }
  }
}

// ── 两套错误 + 自动配置提示合并展示：按「谁先变成非空」排序 ──
const errorSeq = ref<{ link: number, remote: number }>({ link: 0, remote: 0 })
let errorCounter = 0

function trackError(kind: "link" | "remote", text: string): void {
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

/** 合并后的提示行：先出现的先显示，两条都在就两条都显示 */
const noticeLines = computed<string[]>(() => {
  const entries: { text: string, seq: number }[] = []
  if (props.linkError) {
    entries.push({ text: props.linkError, seq: errorSeq.value.link || Number.MAX_SAFE_INTEGER })
  }
  if (props.remoteError) {
    entries.push({ text: props.remoteError, seq: errorSeq.value.remote || Number.MAX_SAFE_INTEGER })
  }
  if (configHint.value) {
    entries.push({ text: configHint.value, seq: 0 })
  }
  return entries.sort((a, b) => a.seq - b.seq).map((e) => e.text)
})
</script>

<style lang="scss">
@use "../../styles/RemoteLinkList.scss";
@use "../../styles/index.scss";
</style>
