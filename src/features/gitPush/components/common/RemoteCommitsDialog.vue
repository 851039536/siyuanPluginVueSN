<!-- 远程差异提交弹窗：展示远程/本地两侧各自独有的提交（可展开文件清单），分叉时提供合并入口 -->
<template>
  <Teleport to="body">
    <div
      class="gp-mask"
      @click.self="onMaskClick"
    >
      <div class="gp-dialog rcd-dialog">
        <div class="gp-dialog-header">
          <span class="gp-dialog-title">
            {{ i18n.remoteCommitsTitle }}
            <span class="rcd-title-remote">{{ remoteLabel }}</span>
          </span>
          <button
            class="vp-btn vp-btn--ghost vp-btn--xs"
            :disabled="merging"
            @click="onMaskClick"
          >
            <Icon
              icon="mdi:close"
              height="10"
            />
          </button>
        </div>

        <div class="gp-dialog-body">
          <p class="rcd-hint">{{ i18n.remoteCommitsHint }}</p>

          <div
            v-if="loading"
            class="gp-loading"
          >
            <Loader />
          </div>

          <div
            v-else-if="loadError"
            class="rcd-error"
          >
            <Icon
              icon="mdi:alert-circle-outline"
              height="12"
            />
            <span>{{ loadError }}</span>
            <Button
              variant="ghost"
              size="xsmall"
              dense
              @click="load"
            >
              {{ i18n.remoteCommitsRetry }}
            </Button>
          </div>

          <template v-else-if="info">
            <p
              v-if="!info.remoteRef"
              class="rcd-note"
            >{{ i18n.remoteCommitsNoRemoteRef }}</p>

            <!-- 远程新增：远程有、本地没有 —— 「不知道远程提交了什么」的主答案 -->
            <section
              v-if="info.remoteOnly.length"
              class="rcd-section"
            >
              <div class="rcd-section-title">
                <Icon
                  icon="mdi:arrow-down"
                  height="11"
                />
                <span>{{ i18n.remoteCommitsRemoteSection }}</span>
                <span class="rcd-count">{{ info.remoteTotal }}</span>
              </div>
              <div class="rcd-list">
                <template
                  v-for="entry in info.remoteOnly"
                  :key="entry.hash"
                >
                  <div
                    class="rcd-row"
                    :class="{ 'rcd-row--open': expandedHash === entry.hash }"
                    role="button"
                    tabindex="0"
                    :title="entry.message"
                    @click="toggleExpand(entry.hash)"
                    @keydown.enter.prevent="toggleExpand(entry.hash)"
                    @keydown.space.prevent="toggleExpand(entry.hash)"
                  >
                    <span
                      class="rcd-hash"
                      :title="`${entry.hash}\n${i18n.copyHash}`"
                      role="button"
                      tabindex="0"
                      @click.stop="copyHash(entry)"
                      @keydown.enter.stop.prevent="copyHash(entry)"
                      @keydown.space.stop.prevent="copyHash(entry)"
                    >{{ copiedKey === entry.hash ? i18n.copied : shortHash(entry.hash) }}</span>
                    <span class="rcd-subject">{{ entry.message }}</span>
                    <span class="rcd-meta">
                      <span class="rcd-author">{{ entry.author }}</span>
                      <span
                        class="rcd-date"
                        :title="entry.date"
                      >{{ relativeTime(entry.date, i18n) }}</span>
                    </span>
                  </div>
                  <CommitFilesList
                    v-if="expandedHash === entry.hash"
                    class="rcd-files"
                    :i18n="i18n"
                    :project="project"
                    :hash="entry.hash"
                    :heading-text="i18n.commitFilesTitle"
                    :list-height="180"
                  />
                </template>
              </div>
              <p
                v-if="info.remoteTotal > info.remoteOnly.length"
                class="rcd-more"
              >{{ fmtTemplate(i18n.remoteCommitsMore, info.remoteOnly.length, info.remoteTotal) }}</p>
            </section>

            <!-- 本地待推送：本地有、远程没有 -->
            <section
              v-if="info.localOnly.length"
              class="rcd-section"
            >
              <div class="rcd-section-title">
                <Icon
                  icon="mdi:arrow-up"
                  height="11"
                />
                <span>{{ i18n.remoteCommitsLocalSection }}</span>
                <span class="rcd-count">{{ info.localTotal }}</span>
              </div>
              <div class="rcd-list">
                <template
                  v-for="entry in info.localOnly"
                  :key="entry.hash"
                >
                  <div
                    class="rcd-row"
                    :class="{ 'rcd-row--open': expandedHash === entry.hash }"
                    role="button"
                    tabindex="0"
                    :title="entry.message"
                    @click="toggleExpand(entry.hash)"
                    @keydown.enter.prevent="toggleExpand(entry.hash)"
                    @keydown.space.prevent="toggleExpand(entry.hash)"
                  >
                    <span
                      class="rcd-hash"
                      :title="`${entry.hash}\n${i18n.copyHash}`"
                      role="button"
                      tabindex="0"
                      @click.stop="copyHash(entry)"
                      @keydown.enter.stop.prevent="copyHash(entry)"
                      @keydown.space.stop.prevent="copyHash(entry)"
                    >{{ copiedKey === entry.hash ? i18n.copied : shortHash(entry.hash) }}</span>
                    <span class="rcd-subject">{{ entry.message }}</span>
                    <span class="rcd-meta">
                      <span class="rcd-author">{{ entry.author }}</span>
                      <span
                        class="rcd-date"
                        :title="entry.date"
                      >{{ relativeTime(entry.date, i18n) }}</span>
                    </span>
                  </div>
                  <CommitFilesList
                    v-if="expandedHash === entry.hash"
                    class="rcd-files"
                    :i18n="i18n"
                    :project="project"
                    :hash="entry.hash"
                    :heading-text="i18n.commitFilesTitle"
                    :list-height="180"
                  />
                </template>
              </div>
              <p
                v-if="info.localTotal > info.localOnly.length"
                class="rcd-more"
              >{{ fmtTemplate(i18n.remoteCommitsMore, info.localOnly.length, info.localTotal) }}</p>
            </section>

            <div
              v-if="!info.remoteOnly.length && !info.localOnly.length"
              class="rcd-empty"
            >{{ i18n.remoteCommitsEmpty }}</div>
          </template>
        </div>

        <!-- 分叉才有合并入口：仅一侧有提交时快进拉取/推送即可，不需要 merge 提交 -->
        <div
          v-if="canMerge"
          class="gp-dialog-footer rcd-footer"
        >
          <p class="rcd-merge-hint">{{ i18n.mergeRemoteHint }}</p>
          <div class="rcd-merge-actions">
            <span
              v-if="mergeError"
              class="rcd-merge-error"
              :title="mergeError"
            >{{ mergeError }}</span>
            <Button
              v-if="mergeArmed"
              variant="ghost"
              size="xsmall"
              :disabled="merging"
              @click="mergeArmed = false"
            >
              {{ i18n.cancel }}
            </Button>
            <Button
              :variant="mergeArmed ? 'danger' : 'primary'"
              size="xsmall"
              :loading="merging"
              :disabled="merging"
              @click="handleMergeClick"
            >
              {{ mergeArmed ? i18n.mergeRemoteArmed : i18n.mergeRemoteBtn }}
            </Button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
// 「远程差异提交」弹窗：只读明细（远程/本地两侧）+ 分叉时的合并入口。
// 数据来自本地 refs/remotes（不联网）；合并走 manager.mergeRemoteIntoCurrent（写锁 + merge --no-ff）。
import type {
  CommitLogEntry,
  DivergedCommitsInfo,
  GitProject,
  PlatformKey,
} from "../../types"
import { Icon } from "@iconify/vue"
import { computed, inject, onMounted, ref } from "vue"
import Button from "@/components/Button.vue"
import Loader from "@/components/Loader.vue"
import { copyToClipboard } from "@/utils/domUtils"
import { getErrorMessage } from "@/utils/stringUtils"
import { useKeyedCopyFeedback } from "../../composables/useCopyFeedback"
import { useDialogClose } from "../../composables/useDialogClose"
import { CARD_SERVICES_KEY } from "../../types"
import {
  platformLabel,
  relativeTime,
} from "../../utils"
import { fmtTemplate } from "../../utils/i18nFormat"
import CommitFilesList from "./CommitFilesList.vue"

const props = defineProps<{
  i18n: Record<string, any>
  project: GitProject
  /** 目标平台（决定读哪个远程的跟踪分支） */
  remoteKey: PlatformKey
}>()

const emit = defineEmits<{
  close: []
  /** 合并结束（成功或产生冲突）；父层负责刷新卡片状态并关闭弹窗 */
  merged: [payload: { conflicted: boolean }]
}>()

const services = inject(CARD_SERVICES_KEY)!
const { manager } = services

const info = ref<DivergedCommitsInfo | null>(null)
const loading = ref(true)
/** 读取失败（路径失效 / git 报错）；与「确实没有差异」区分开 */
const loadError = ref("")
/** 当前展开文件清单的提交 hash（空串 = 全部收起；同时只展开一条，避免叠出一屏文件列表） */
const expandedHash = ref("")
const merging = ref(false)
/** 合并二次确认（第一次点击只改按钮文案，第二次才执行） */
const mergeArmed = ref(false)
const mergeError = ref("")
const { copiedKey, notifyCopied } = useKeyedCopyFeedback(1500)

const remoteLabel = computed(() => platformLabel(props.remoteKey))

/** 两侧都有独有提交 = 已分叉：此时快进拉取/推送都不可行，才需要「合并远程提交」 */
const canMerge = computed(() => {
  const data = info.value
  return !loading.value && !loadError.value && !!data
    && data.remoteTotal > 0 && data.localTotal > 0
})

function shortHash(hash: string): string {
  return hash.slice(0, 7)
}

async function load() {
  loading.value = true
  loadError.value = ""
  try {
    info.value = await manager.getDivergedCommits(props.project.id, props.remoteKey)
    if (info.value.error) loadError.value = info.value.error
  } catch (e: unknown) {
    loadError.value = fmtTemplate(
      props.i18n.remoteCommitsLoadFailed,
      getErrorMessage(e) || String(e),
    )
  } finally {
    loading.value = false
  }
}

function toggleExpand(hash: string) {
  expandedHash.value = expandedHash.value === hash ? "" : hash
}

/** 复制完整 hash（与 Reflog / 提交日志同一交互：点击即复制，行内短暂显示「已复制」） */
async function copyHash(entry: CommitLogEntry): Promise<void> {
  const ok = await copyToClipboard(entry.hash)
  if (ok) notifyCopied(entry.hash)
}

function handleMergeClick() {
  if (merging.value) return
  if (!mergeArmed.value) {
    mergeArmed.value = true
    return
  }
  void doMerge()
}

async function doMerge() {
  merging.value = true
  mergeError.value = ""
  try {
    // 锁定弹窗加载时的 ref sha：期间若有后台 fetch 更新了跟踪引用，合并会被中止，
    // 避免把「明细里没看到的提交」合进来（详见 RemoteOps.mergeRemoteIntoCurrent）。
    const result = await manager.mergeRemoteIntoCurrent(props.project.id, props.remoteKey, {
      expectedRemoteSha: info.value?.remoteSha,
    })
    if (result.ok || result.conflicts) {
      emit("merged", { conflicted: !!result.conflicts })
      return
    }
    mergeError.value = result.stderr || props.i18n.mergeRemoteFailed
  } catch (e: unknown) {
    mergeError.value = `${props.i18n.mergeRemoteFailed}：${getErrorMessage(e) || String(e)}`
  } finally {
    merging.value = false
  }
}

// Esc / 遮罩关闭；合并进行中忽略关闭请求（写操作在途，关掉会让用户以为被取消）
const { onMaskClick } = useDialogClose({
  onClose: () => emit("close"),
  busy: merging,
  lockBodyScroll: true,
})

onMounted(load)
</script>

<style lang="scss">
@use "../../styles/RemoteCommitsDialog.scss";
@use "../../styles/index.scss";
</style>
