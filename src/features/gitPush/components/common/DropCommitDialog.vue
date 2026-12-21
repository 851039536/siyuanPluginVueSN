<!-- gitPush 删除历史提交弹窗（自包含：四项前置校验、bundle 备份、commit-tree 删除执行） -->
<template>
  <Teleport to="body">
    <div
      class="gp-mask"
      @click.self="onMaskClick"
    >
      <div
        class="gp-dialog gp-drop-dialog"
        :class="{ 'gp-drop-dialog--wide': contentTab === 'diff' }"
      >
        <div class="gp-dialog-header">
          <!-- 同一窗体两个页签：删除历史提交 / 改动审阅（不再叠第二层弹窗） -->
          <div
            class="gp-review-tabs"
            role="tablist"
          >
            <button
              type="button"
              role="tab"
              class="gp-review-tab"
              :class="{ 'is-active': contentTab === 'drop' }"
              :aria-selected="contentTab === 'drop'"
              @click="contentTab = 'drop'"
            >
              {{ i18n.dropCommitTitle }}
            </button>
            <button
              type="button"
              role="tab"
              class="gp-review-tab"
              :class="{ 'is-active': contentTab === 'diff' }"
              :aria-selected="contentTab === 'diff'"
              :disabled="loading || !project"
              @click="openReviewTab"
            >
              {{ i18n.diffStreamTitle }}
            </button>
          </div>
          <button
            class="vp-btn vp-btn--ghost vp-btn--xs"
            :disabled="busy"
            @click="emit('close')"
          >
            <Icon
              icon="mdi:close"
              height="10"
            />
          </button>
        </div>

        <div
          class="gp-dialog-body"
          :class="{ 'gp-drop-body--review': contentTab === 'diff' }"
        >
          <!-- 加载中 -->
          <div
            v-if="contentTab === 'drop' && loading"
            class="gp-loading"
          >
            <Loader />
          </div>

          <template v-else-if="contentTab === 'drop'">
            <!-- 项目信息 + 提交 hash（完整 40 位，word-break 防溢出；悬停复制） -->
            <div class="gp-drop-meta">
              <span class="gp-drop-project">{{ project?.name || target.projectName }}</span>
              <span
                class="gp-drop-hash"
                role="button"
                tabindex="0"
                :title="i18n.copyHash"
                :aria-label="i18n.copyHash"
                @click="copyHash"
                @keydown.enter.prevent="copyHash"
                @keydown.space.prevent="copyHash"
              >{{ copied ? i18n.copied : target.hash }}</span>
            </div>

            <!-- 原提交信息 -->
            <div class="gp-drop-block">
              <!-- 标签："待删除提交" -->
              <label class="gp-label">{{ i18n.dropCommitTargetLabel }}</label>
              <pre class="gp-drop-original">{{ target.message }}</pre>
            </div>

            <!-- 该提交修改的文件清单（辅助判断删除影响范围；行点击可查看差异） -->
            <div class="gp-drop-files">
              <CommitFilesList
                v-if="project"
                :i18n="i18n"
                :project="project"
                :hash="target.hash"
                :heading-text="i18n.commitFilesTitle"
                :list-height="170"
                :auto-open-diff="false"
                @open-diff="openReviewAt"
              />
            </div>

            <!-- 内容不变说明（本操作的核心语义） -->
            <div class="gp-drop-note">
              <Icon
                icon="mdi:information-outline"
                height="12"
              />
              <span>{{ i18n.dropCommitBody }}</span>
            </div>

            <!-- 不可删除原因提示 -->
            <div
              v-if="!canDrop"
              class="gp-drop-warning"
            >
              <Icon
                icon="mdi:alert-circle-outline"
                height="12"
              />
              <span>{{ blockedReason }}</span>
            </div>

            <!-- hash 重写 + 强推警告 -->
            <div
              v-if="canDrop"
              class="gp-drop-warning gp-drop-warning--danger"
            >
              <Icon
                icon="mdi:alert-circle-outline"
                height="12"
              />
              <span>{{ i18n.dropCommitForcePushHint }}</span>
            </div>

            <!-- 备份中提示 -->
            <div
              v-if="backingUp"
              class="gp-drop-warning"
            >
              <Icon
                icon="mdi:loading"
                height="12"
                class="gp-spin"
              />
              <span>{{ i18n.dropCommitBackupRunning }}</span>
            </div>

            <!-- 删除执行中提示（含重写计数 + 进度条） -->
            <div
              v-if="dropping"
              class="gp-drop-warning"
            >
              <Icon
                icon="mdi:alert-circle-outline"
                height="12"
              />
              <span>{{ dropProgress ? i18n.dropCommitRunningProgress.replace("{0}", String(dropProgress.current)).replace("{1}", String(dropProgress.total)) : i18n.dropCommitRunning }}</span>
              <!-- 重写进度条（细条，宽度随计数实时更新） -->
              <div class="gp-drop-progress">
                <div
                  class="gp-drop-progress-bar"
                  :style="{ width: `${dropProgress && dropProgress.total > 0 ? Math.round(dropProgress.current / dropProgress.total * 100) : 0}%` }"
                />
              </div>
            </div>

            <!-- 执行失败提示 -->
            <div
              v-if="error"
              class="gp-drop-warning gp-drop-warning--error"
            >
              <Icon
                icon="mdi:alert-circle-outline"
                height="12"
              />
              <span>{{ error }}</span>
            </div>

            <!-- 删除前自动备份开关（持久化偏好：切换即时保存，下次打开弹窗恢复上次选择） -->
            <div
              v-if="!loading && projectPath"
              class="gp-drop-backup-toggle"
            >
              <label class="gp-drop-backup-toggle-label">
                <input
                  type="checkbox"
                  class="gp-set-switch"
                  :checked="autoBackup"
                  :disabled="busy"
                  @change="onAutoBackupChange(($event.target as HTMLInputElement).checked)"
                />
                <!-- 开关标签："删除前自动备份" -->
                <span>{{ i18n.dropCommitAutoBackup }}</span>
              </label>
              <!-- 关闭态警告："已关闭自动备份，本次删除不会生成备份文件" -->
              <span
                v-if="!autoBackup"
                class="gp-drop-backup-toggle-warn"
              >{{ i18n.dropCommitNoBackupHint }}</span>
              <!-- 开启态说明：关闭开关的后果 -->
              <span
                v-else
                class="gp-drop-backup-toggle-tip"
              >{{ i18n.dropCommitAutoBackupTip }}</span>
            </div>

            <!-- 备份操作条（常驻）：路径 + 打开文件夹 + 清理备份；有本次备份时显示 bundle 文件路径，否则显示备份目录路径 -->
            <div
              v-if="!loading && projectPath"
              class="gp-drop-backup"
            >
              <Icon
                class="gp-drop-backup-icon"
                icon="mdi:content-save-check-outline"
                height="12"
              />
              <!-- 标签："备份目录"（有本次备份时："已备份删除前的完整历史"） -->
              <span class="gp-drop-backup-label">{{ backupLabel }}</span>
              <!-- 备份路径（等宽字体，超长省略，hover 提示全路径） -->
              <span
                class="gp-drop-backup-path"
                :title="displayBackupPath"
              >{{ displayBackupPath }}</span>
              <span class="gp-drop-backup-actions">
                <!-- 打开备份所在文件夹 -->
                <button
                  class="vp-btn vp-btn--ghost vp-btn--sm"
                  :disabled="busy"
                  :title="i18n.dropCommitOpenBackupTip"
                  @click="openBackupFolder"
                >
                  <Icon
                    icon="mdi:folder-open"
                    height="12"
                  />
                  <span>{{ i18n.openFolder }}</span>
                </button>
                <!-- 清理备份：删除备份目录下全部 bundle 文件 -->
                <button
                  class="vp-btn vp-btn--ghost vp-btn--sm"
                  :disabled="busy"
                  :title="i18n.dropCommitBackupCleanupTip"
                  @click="cleanupBackup"
                >
                  <Icon
                    :icon="cleaningBackup ? 'mdi:loading' : 'mdi:delete-outline'"
                    height="12"
                    :class="{ 'gp-spin': cleaningBackup }"
                  />
                  <span>{{ cleaningBackup ? i18n.processing : i18n.dropCommitBackupCleanup }}</span>
                </button>
              </span>
            </div>

            <!-- 备份已清理提示（含清理份数） -->
            <div
              v-if="backupCleaned"
              class="gp-drop-backup-cleaned"
            >
              <Icon
                icon="mdi:check-circle-outline"
                height="12"
              />
              <span>{{ i18n.dropCommitBackupCleaned.replace("{0}", String(backupCleanedCount)) }}</span>
            </div>
          </template>

          <!-- 同一窗体内的改动审阅页：左侧目录树 + 右侧多文件连续流，只读 -->
          <div
            v-else
            class="gp-review-pane"
          >
            <div
              v-if="reviewLoading"
              class="gp-loading"
            >
              <Loader />
            </div>
            <div
              v-else-if="reviewError"
              class="gp-drop-warning gp-drop-warning--error"
            >
              <Icon
                icon="mdi:alert-circle-outline"
                height="12"
              />
              <span>{{ reviewError }}</span>
            </div>
            <CommitDiffReviewDialog
              v-else-if="project"
              embedded
              :i18n="i18n"
              :project="project"
              :hash="target.hash"
              :files="reviewFiles"
              :focus-file="reviewFocus"
            />
          </div>
        </div>

        <div
          v-if="contentTab === 'drop'"
          class="gp-dialog-footer"
        >
          <!-- 底部提示：随备份开关切换（开=已自动备份，关=仅 reflog 可恢复） -->
          <span class="gp-drop-hint">{{ autoBackup ? i18n.dropCommitRecoverHint : i18n.dropCommitAutoBackupTip }}</span>
          <div class="gp-grow" />
          <!-- 完成（删除成功后展示备份路径，由用户点击关闭） -->
          <button
            v-if="done"
            class="vp-btn vp-btn--primary vp-btn--sm"
            @click="emit('close')"
          >
            <Icon
              icon="mdi:check"
              height="12"
            />
            <span>{{ i18n.dropCommitDone }}</span>
          </button>
          <template v-else>
            <!-- 取消 -->
            <button
              class="vp-btn vp-btn--ghost vp-btn--sm"
              :disabled="busy"
              @click="emit('close')"
            >
              {{ i18n.cancel }}
            </button>
            <!-- 确认删除（危险操作，红色） -->
            <button
              class="vp-btn vp-btn--danger vp-btn--sm"
              :disabled="!canDrop || busy"
              @click="performDrop"
            >
              <Icon
                :icon="dropping ? 'mdi:loading' : 'mdi:delete-outline'"
                height="12"
                :class="{ 'gp-spin': dropping }"
              />
              <span>{{ i18n.dropCommitConfirm }}</span>
            </button>
          </template>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
// gitPush 删除历史提交弹窗（自包含：校验 HEAD/merge/祖先/rebase 四态，备份后执行 commit-tree 删除）
import type {
  CommitFixTarget,
  FileChange,
  GitProject,
} from "../../types"
import { Icon } from "@iconify/vue"
import {
  computed,
  inject,
  onMounted,
  ref,
} from "vue"
import Loader from "@/components/Loader.vue"
import { copyToClipboard } from "@/utils/domUtils"
import { getNodeFsPathOs } from "@/utils/nodeModules"
import { getErrorMessage } from "@/utils/stringUtils"
import { useCopyFeedback } from "../../composables/useCopyFeedback"
import { saveStrict } from "../../utils/strictSave"
import { useDialogClose } from "../../composables/useDialogClose"
import { useCommitReviewFiles } from "../../composables/useCommitReviewFiles"
import { CARD_SERVICES_KEY } from "../../types"
import {
  openLocalPath,
  resolveValidPath,
} from "../../utils"
import CommitFilesList from "./CommitFilesList.vue"
import CommitDiffReviewDialog from "../ListView/CommitDiffReviewDialog.vue"

const props = defineProps<{
  i18n: Record<string, any>
  target: CommitFixTarget
}>()

const emit = defineEmits<{
  close: []
  saved: [projectId: string]
}>()

const services = inject(CARD_SERVICES_KEY)!
const { manager } = services

const project = ref<GitProject | null>(null)
const loading = ref(true)
/** 当前页签：删除历史提交 / 同一窗体里的改动审阅 */
const contentTab = ref<"drop" | "diff">("drop")
/** 改动审阅页的数据（懒加载，仅首次切到该页时取一次） */
const reviewFocus = ref<FileChange | null>(null)
/** 备份中（bundle create --all） */
const backingUp = ref(false)
/** 删除执行中（历史重写） */
const dropping = ref(false)
/** 历史重写进度（{current, total}，null = 尚未开始） */
const dropProgress = ref<{ current: number, total: number } | null>(null)
/** 执行失败信息 */
const error = ref("")
/** 已生成的 bundle 备份文件完整路径（删除执行前的唯一恢复点；空 = 尚未生成） */
const backupPath = ref("")
/** 备份清理中（删除 bundle 恢复点文件） */
const cleaningBackup = ref(false)
/** 备份是否已被用户清理（清理后备份条切换为已清理提示） */
const backupCleaned = ref(false)
/** 本次清理的备份份数（已清理提示条展示用） */
const backupCleanedCount = ref(0)
/** 项目备份目录路径（init 时获取，操作条常驻展示与打开文件夹用） */
const backupDir = ref("")
/** 删除是否已成功完成（完成后停留展示备份路径，由用户点「完成」关闭） */
const done = ref(false)
const headHash = ref("")
/** 仓库是否处于 rebase 中断状态（上次重写失败的残留，此时任何重写都必须阻止） */
const rebaseStuck = ref(false)
/** 目标是否为当前 HEAD 的祖先（非祖先时删除无效） */
const isAncestor = ref(false)
/** 删除前是否自动创建 bundle 备份（持久化偏好，默认开启；关闭时跳过备份直接删除） */
const autoBackup = ref(true)

/** 是否有操作进行中（备份/删除/清理备份中禁止关闭与重复提交） */
const busy = computed(() => backingUp.value || dropping.value || cleaningBackup.value)

const projectPath = computed(() => project.value ? resolveValidPath(project.value) : "")
const {
  files: reviewFiles,
  loading: reviewLoading,
  error: reviewError,
  ensure: ensureReviewFiles,
} = useCommitReviewFiles(manager, () => project.value, () => props.target.hash)

/** hash 徽章复制反馈（2s「已复制」文案；定时器清理由 composable 承担） */
const {
  copied,
  notifyCopied,
} = useCopyFeedback()

/** 点击 hash 徽章复制完整哈希（git 定位/分享用） */
async function copyHash() {
  const ok = await copyToClipboard(props.target.hash)
  if (ok) notifyCopied()
}

/** 操作条展示路径：有本次备份时显示 bundle 文件路径，否则显示备份目录路径 */
const displayBackupPath = computed(() =>
  backupPath.value && !backupCleaned.value ? backupPath.value : backupDir.value,
)

/** 操作条标签：有本次备份时显示备份完成文案，否则显示备份目录文案 */
const backupLabel = computed(() =>
  backupPath.value && !backupCleaned.value ? props.i18n.dropCommitBackupDone : props.i18n.dropCommitBackupDirLabel,
)

/** 目标是否为 HEAD（删 HEAD = reset 语义，阻止） */
const isHeadTarget = computed(() => !!headHash.value && headHash.value.startsWith(props.target.hash))

/** 是否可执行删除：非 HEAD、非 merge、为 HEAD 祖先、非 rebase 残留 */
const canDrop = computed(() =>
  !!projectPath.value && !!headHash.value && !isHeadTarget.value
  && props.target.isMerge !== true && isAncestor.value && !rebaseStuck.value,
)

/** 不可删除时的提示文案（按阻断优先级） */
const blockedReason = computed(() => {
  if (rebaseStuck.value) return props.i18n.ruleFixRebaseStuck
  if (isHeadTarget.value) return props.i18n.dropCommitBlockedHead
  if (props.target.isMerge === true) return props.i18n.dropCommitBlockedMerge
  if (!isAncestor.value) return props.i18n.dropCommitBlockedAncestor
  return ""
})

// Esc / 遮罩点击关闭统一走 useDialogClose（父层 v-if 控制挂载，挂载即可见；
// 备份/删除/清理进行中由 busy 守卫忽略关闭，与原先手写语义一致）
const { onMaskClick } = useDialogClose({
  onClose: () => emit("close"),
  busy,
})

onMounted(() => {
  void init()
})

async function init() {
  try {
    const p = await manager.getProjectById(props.target.projectId)
    project.value = p ?? null
    if (!p) return
    const path = resolveValidPath(p)
    const [head, stuck, ancestor, backupDirPath, dropPrefs] = await Promise.all([
      manager.getHeadHash(path),
      manager.isInRebaseState(path),
      manager.isAncestorOfHead(path, props.target.hash),
      manager.getProjectBackupDir(path).catch(() => ""),
      // 恢复上次选择的备份策略（持久化偏好，无记录时默认开启）
      manager.storage.dropCommitPrefs.loadOrDefault(),
    ])
    headHash.value = head
    rebaseStuck.value = stuck
    isAncestor.value = ancestor
    backupDir.value = backupDirPath
    autoBackup.value = dropPrefs.autoBackup
  } finally {
    loading.value = false
  }
}

/** 点「改动审阅」页签：切页并准备该提交的文件清单 */
function openReviewTab() {
  if (loading.value || !project.value) return
  contentTab.value = "diff"
  void ensureReviewFiles()
}

/** 点删除页里的文件：直接切到同一窗体的审阅页并定位到该文件 */
function openReviewAt(file: FileChange) {
  reviewFocus.value = file
  openReviewTab()
}

/** 切换删除前自动备份：更新状态并即时持久化（下次打开弹窗恢复该选择；保存失败回退并告警） */
async function onAutoBackupChange(val: boolean) {
  const previous = autoBackup.value
  autoBackup.value = val
  try {
    await saveStrict(manager.storage.dropCommitPrefs, { autoBackup: val }, "git-push-dropcommit-prefs")
  } catch (e) {
    autoBackup.value = previous
    console.error("[gitPush] 保存删除备份偏好失败:", e)
  }
}

/** 执行删除：自动备份开启时先 bundle 全量备份（失败即中止）再图重建删除，关闭时跳过备份直接删除；成功后停留展示结果 */
async function performDrop() {
  if (!canDrop.value || busy.value || !projectPath.value) return
  error.value = ""
  done.value = false
  backupPath.value = ""
  backupCleaned.value = false
  backupCleanedCount.value = 0
  try {
    // 开启时先备份后删除（成功后保留弹窗展示备份路径，撤销恢复点需用户主动关闭）
    if (autoBackup.value) {
      backingUp.value = true
      backupPath.value = await manager.createProjectBackup(projectPath.value)
      backingUp.value = false
    }
    dropping.value = true
    dropProgress.value = null
    await manager.dropCommit(projectPath.value, props.target.hash, (current, total) => {
      dropProgress.value = {
        current,
        total,
      }
    })
    done.value = true
    emit("saved", props.target.projectId)
  } catch (e: unknown) {
    console.error("[gitPush] 删除历史提交失败:", e)
    error.value = getErrorMessage(e) || props.i18n.dropCommitFailed
  } finally {
    backingUp.value = false
    dropping.value = false
    dropProgress.value = null
  }
}

/** 清理备份：删除项目备份目录下全部 bundle 文件，成功后备份条切换为已清理提示 */
async function cleanupBackup() {
  if (!projectPath.value || cleaningBackup.value) return
  cleaningBackup.value = true
  error.value = ""
  try {
    backupCleanedCount.value = await manager.deleteProjectBackups(projectPath.value)
    backupPath.value = ""
    backupCleaned.value = true
  } catch (e: unknown) {
    console.error("[gitPush] 清理备份失败:", e)
    error.value = getErrorMessage(e) || props.i18n.dropCommitBackupCleanupFailed
  } finally {
    cleaningBackup.value = false
  }
}

/** 在文件管理器中打开备份文件夹（bundle 保留删除前完整历史，可 git clone 恢复） */
async function openBackupFolder() {
  const nodePath = getNodeFsPathOs()?.path
  if (!nodePath) return
  const dir = backupDir.value || (backupPath.value ? nodePath.dirname(backupPath.value) : "")
  if (!dir) return
  await openLocalPath(dir)
}
</script>

<style lang="scss">
@use "../../styles/DropCommitDialog.scss";
</style>
