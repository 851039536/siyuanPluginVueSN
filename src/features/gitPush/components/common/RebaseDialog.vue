<!-- gitPush 交互式变基弹窗：线性区间内重排 / 合并 / 改写信息 / 丢弃，提交前自动备份 -->
<template>
  <!-- Teleport 到 body：与文件历史等弹窗同口径，避免卡片/面板的 overflow 与层级把窗体顶部裁掉 -->
  <Teleport to="body">
    <Dialog
      :visible="true"
      :closable="false"
      size="large"
      :style="dialogStyle"
      @update:visible="emit('close')"
    >
      <!-- 自定义标题栏：图标 + 标题 + 区间摘要 + 关闭（默认标题栏放不下区间信息） -->
      <template #header="{ headerId }">
        <div class="gp-rb__title-row">
          <Icon
            icon="mdi:source-branch-sync"
            height="12"
          />
          <span
            :id="headerId"
            class="gp-rb__title"
          >{{ i18n.rebaseTitle }}</span>
          <span
            v-if="!initError && rows.length"
            class="gp-rb__title-range"
          >{{ i18n.rebaseRangeValue.replace("{0}", String(rows.length)).replace("{1}", baseLabel) }}</span>
        </div>
        <Button
          variant="ghost"
          size="xsmall"
          dense
          icon="close"
          :title="i18n.close"
          @click="emit('close')"
        />
      </template>

      <div class="gp-rb">
        <div class="gp-rb__hint">
          {{ i18n.rebaseHint }}
        </div>

        <div
          v-if="!initError"
          class="gp-rb__meta"
        >
          <span class="gp-rb__meta-warn">{{ i18n.rebaseForcePushHint }}</span>
        </div>

      <!-- 区间/选择不合法：直接说明原因，不渲染可操作列表 -->
      <div
        v-if="initError"
        class="gp-rb__error"
        role="alert"
      >
        {{ initError }}
      </div>

      <div
        v-else
        class="gp-rb__list"
      >
        <div
          v-for="(row, index) in rows"
          :key="row.hash"
          class="gp-rb__item"
          :class="{ 'gp-rb__item--drop': row.action === 'drop' }"
        >
          <div class="gp-rb__row">
            <span class="gp-rb__index">{{ index + 1 }}</span>
            <code
              class="gp-rb__hash"
              :title="row.hash"
            >{{ row.hash.slice(0, 7) }}</code>
            <span
              class="gp-rb__subject"
              :title="row.subject"
            >{{ row.subject }}</span>
            <Select
              class="gp-rb__action"
              size="xsmall"
              :model-value="row.action"
              :options="actionOptions(index)"
              :aria-label="i18n.rebaseActionLabel"
              :disabled="busy"
              @update:model-value="(value) => onActionChange(row, value)"
            />
            <span class="gp-rb__move">
              <Button
                variant="ghost"
                size="xsmall"
                dense
                icon="chevronUp"
                :title="i18n.rebaseMoveUp"
                :disabled="index === 0 || busy"
                @click.stop="move(index, -1)"
              />
              <Button
                variant="ghost"
                size="xsmall"
                dense
                icon="chevronDown"
                :title="i18n.rebaseMoveDown"
                :disabled="index === rows.length - 1 || busy"
                @click.stop="move(index, 1)"
              />
            </span>
          </div>
          <!-- reword：编辑完整提交信息（首次切到该动作时从仓库读取 %B 预填） -->
          <div
            v-if="row.action === 'reword'"
            class="gp-rb__reword"
          >
            <Textarea
              v-model="row.message"
              size="xsmall"
              :rows="3"
              :disabled="busy"
              :placeholder="i18n.rebaseRewordPlaceholder"
            />
          </div>
        </div>
      </div>

      <div
        v-if="validation"
        class="gp-rb__error"
        role="alert"
      >
        {{ validation }}
      </div>

      <!-- 执行中 / 失败提示 -->
      <div
        v-if="backingUp"
        class="gp-rb__status"
      >
        <Icon
          icon="mdi:loading"
          height="12"
          class="gp-spin"
        />
        <span>{{ i18n.rebaseBackupTip }}</span>
      </div>
      <div
        v-if="running"
        class="gp-rb__status"
      >
        <Icon
          icon="mdi:loading"
          height="12"
          class="gp-spin"
        />
        <span>{{ progress ? i18n.rebaseRunningProgress.replace("{0}", String(progress.current)).replace("{1}", String(progress.total)) : i18n.rebaseRunning }}</span>
        <div class="gp-rb__progress">
          <div
            class="gp-rb__progress-bar"
            :style="{ width: `${progress && progress.total > 0 ? Math.round(progress.current / progress.total * 100) : 0}%` }"
          />
        </div>
      </div>
      <div
        v-if="error"
        class="gp-rb__error"
        role="alert"
      >
        {{ error }}
      </div>
      <div
        v-if="done"
        class="gp-rb__status gp-rb__status--ok"
      >
        <Icon
          icon="mdi:check-circle-outline"
          height="12"
        />
        <span>{{ i18n.rebaseDone }}</span>
      </div>
      <!-- 成功后停留展示备份路径，便于用户确认恢复点 -->
      <div
        v-if="done && backupPath"
        class="gp-rb__backup"
      >
        <span
          class="gp-rb__backup-path"
          :title="backupPath"
        >{{ i18n.rebaseBackupDone }} · {{ backupPath }}</span>
      </div>

      <!-- 备份开关 + 备份路径（与删除提交弹窗同口径：默认开启，bundle 全量备份） -->
      <div
        v-if="!done && !initError"
        class="gp-rb__backup"
      >
        <label class="gp-rb__backup-label">
          <input
            type="checkbox"
            class="gp-set-switch"
            :checked="autoBackup"
            :disabled="busy"
            @change="autoBackup = ($event.target as HTMLInputElement).checked"
          />
          <span>{{ i18n.rebaseBackupToggle }}</span>
        </label>
        <span
          v-if="!autoBackup"
          class="gp-rb__backup-warn"
        >{{ i18n.rebaseBackupTip }}</span>
        <span
          v-else-if="backupPath"
          class="gp-rb__backup-path"
          :title="backupPath"
        >{{ i18n.rebaseBackupDone }} · {{ backupPath }}</span>
        <span
          v-else
          class="gp-rb__backup-tip"
        >{{ i18n.rebaseBackupTip }}</span>
      </div>
    </div>

    <template #footer>
      <div class="gp-rb__footer">
        <span class="gp-rb__footer-hint">{{ i18n.rebaseDirtyHint }}</span>
        <div class="gp-grow" />
        <Button
          v-if="done"
          variant="primary"
          size="small"
          @click="emit('close')"
        >
          {{ i18n.close }}
        </Button>
        <template v-else>
          <Button
            variant="ghost"
            size="small"
            :disabled="busy"
            @click="emit('close')"
          >
            {{ i18n.cancel }}
          </Button>
          <Button
            variant="primary"
            size="small"
            :loading="running"
            :disabled="!canRun"
            @click="run"
          >
            {{ i18n.rebaseConfirm }}
          </Button>
        </template>
      </div>
      </template>
    </Dialog>
  </Teleport>
</template>

<script setup lang="ts">
// 交互式变基弹窗：只负责收集用户选择并调用 manager，计划校验与执行都在纯逻辑/manager 层。
// 区间取「被点击提交 → HEAD」的线性链；执行侧会用最新 git 数据重新校验，防弹窗打开期间历史变化。
import type {
  CommitLogEntry,
  GitProject,
} from "../../types"
import type {
  RebaseActionKind,
  RebaseSelection,
} from "../../utils/rebasePlan"
import { Icon } from "@iconify/vue"
import {
  computed,
  onMounted,
  ref,
} from "vue"
import { getErrorMessage } from "@/utils/stringUtils"
import Button from "@/components/Button.vue"
import Dialog from "@/components/Dialog.vue"
import Select from "@/components/Select.vue"
import Textarea from "@/components/Textarea.vue"
import { useCardServices } from "../../composables/useCardServices"
import { resolveValidPath } from "../../utils"
import { resolveRebaseRange } from "../../utils/rebasePlan"

/** 一次最多参与的提交数：重放是逐条启动 git 进程，区间过长时先选更近的提交 */
const MAX_COMMITS = 100

/** 弹窗内的一行（oldest 在上，与 git rebase todo 的阅读顺序一致） */
interface RebaseRow {
  hash: string
  subject: string
  action: RebaseActionKind
  /** reword 的完整提交信息（未进入 reword 前为空） */
  message: string
}

const props = defineProps<{
  i18n: Record<string, any>
  project: GitProject
  /** 当前加载的提交日志（newest first） */
  entries: CommitLogEntry[]
  /** 被点击的提交：作为区间最老一条（基准为它的父提交） */
  target: CommitLogEntry
}>()

const emit = defineEmits<{
  close: []
  saved: [projectId: string]
}>()

const { services } = useCardServices(() => props.project)
const manager = services.manager

const projectPath = computed(() => resolveValidPath(props.project))
const rows = ref<RebaseRow[]>([])
const baseLabel = ref("")
const initError = ref("")
const error = ref("")
const done = ref(false)
const autoBackup = ref(true)
const backingUp = ref(false)
const running = ref(false)
const backupPath = ref("")
const progress = ref<{ current: number, total: number } | null>(null)

const busy = computed(() => backingUp.value || running.value)

/**
 * 覆盖 Dialog 的 large 档（680px）：一行内含序号/哈希/标题/动作/排序四段，
 * 680px 下标题会被挤到频繁省略。窄窗口仍按 94vw 收敛。
 */
const dialogStyle = {
  "--si-dialog-width": "min(940px, 94vw)",
} as Record<string, string>

onMounted(() => {
  try {
    const range = resolveRebaseRange(
      props.entries.map((entry) => ({
        hash: entry.hash,
        message: entry.message,
        parents: entry.parents,
      })),
      props.target.hash,
    )
    if (range.commits.length > MAX_COMMITS) {
      initError.value = props.i18n.rebaseRangeTooLong.replace("{0}", String(MAX_COMMITS))
      return
    }
    baseLabel.value = range.baseHash.slice(0, 7)
    rows.value = [...range.commits].reverse().map((entry) => ({
      hash: entry.hash,
      subject: entry.message,
      action: "pick",
      message: "",
    }))
  } catch (e) {
    initError.value = getErrorMessage(e) || props.i18n.rebaseFailed
  }
})

const ACTION_LABELS: Array<{ value: RebaseActionKind, key: string }> = [
  { value: "pick", key: "rebaseActionPick" },
  { value: "reword", key: "rebaseActionReword" },
  { value: "squash", key: "rebaseActionSquash" },
  { value: "fixup", key: "rebaseActionFixup" },
  { value: "drop", key: "rebaseActionDrop" },
]

/** 第一条没有可合并的前一条，隐藏 squash/fixup（避免用户选了才被拒绝） */
function actionOptions(index: number) {
  return ACTION_LABELS
    .filter((item) => index > 0 || (item.value !== "squash" && item.value !== "fixup"))
    .map((item) => ({
      value: item.value,
      label: props.i18n[item.key],
    }))
}

/** 动作切换：进入 reword 时按需拉取完整提交信息（日志只有 %s，直接编辑会丢 body） */
function onActionChange(row: RebaseRow, value: string | number | boolean | null) {
  const action = value as RebaseActionKind
  if (!action || action === row.action) return
  row.action = action
  if (action === "reword" && !row.message) void loadFullMessage(row)
}

async function loadFullMessage(row: RebaseRow) {
  if (!projectPath.value) return
  try {
    row.message = (await manager.getCommitFullMessage(projectPath.value, row.hash)) || row.subject
  } catch {
    row.message = row.subject
  }
}

/** 上/下移：交换相邻两行；首行被换成 squash/fixup 时回退为 pick（否则必然被校验拒绝） */
function move(index: number, delta: number) {
  if (busy.value) return
  const target = index + delta
  if (target < 0 || target >= rows.value.length) return
  const list = rows.value
  const [row] = list.splice(index, 1)
  list.splice(target, 0, row)
  const first = list[0]
  if (first.action === "squash" || first.action === "fixup") first.action = "pick"
}

/** 即时校验（与纯计划模块同口径，执行侧还会再校验一次） */
const validation = computed(() => {
  if (initError.value) return ""
  if (rows.value.length === 0) return props.i18n.rebaseEmpty
  if (rows.value.every((row) => row.action === "drop")) return props.i18n.rebaseDropAllBlocked
  if (rows.value.some((row) => row.action === "reword" && !row.message.trim())) return props.i18n.rebaseRewordEmpty
  const first = rows.value[0]
  if (first && (first.action === "squash" || first.action === "fixup")) return props.i18n.rebaseFirstMergeBlocked
  return ""
})

const canRun = computed(() => !initError.value && !validation.value && !busy.value)

/** 执行：可选 bundle 备份 → manager.rebaseCommits → 通知父层刷新 */
async function run() {
  if (!canRun.value || !projectPath.value) return
  error.value = ""
  done.value = false
  backupPath.value = ""
  try {
    if (autoBackup.value) {
      backingUp.value = true
      backupPath.value = await manager.createProjectBackup(projectPath.value)
      backingUp.value = false
    }
    running.value = true
    progress.value = null
    const selection: RebaseSelection[] = rows.value.map((row) => ({
      hash: row.hash,
      action: row.action,
      ...(row.action === "reword" ? { message: row.message } : {}),
    }))
    await manager.rebaseCommits(projectPath.value, props.target.hash, selection, (current, total) => {
      progress.value = {
        current,
        total,
      }
    })
    done.value = true
    emit("saved", props.project.id)
  } catch (e: unknown) {
    console.error("[gitPush] 交互式变基失败:", e)
    error.value = getErrorMessage(e) || props.i18n.rebaseFailed
  } finally {
    backingUp.value = false
    running.value = false
    progress.value = null
  }
}
</script>

<style lang="scss">
@use "../../styles/RebaseDialog.scss";
</style>
