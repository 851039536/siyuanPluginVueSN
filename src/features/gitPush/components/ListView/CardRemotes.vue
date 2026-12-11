<!-- gitPush 项目卡片远程仓库状态（远程列表 + 推送状态徽章，数据经 useCardServices 注入） -->
<template>
  <!-- 远程仓库状态（未配置任何远程时整行隐藏，避免只剩标签和刷新按钮的空行） -->
  <div
    v-if="remoteRows.length"
    class="gp-remotes"
  >
    <span class="gp-remotes-label">{{ i18n.remotesLabel }}</span>
    <Button
      class="gp-section-refresh"
      variant="ghost"
      size="xsmall"
      dense
      icon="refresh"
      :loading="remoteStatusLoading"
      :title="i18n.refreshRemoteStatus"
      @click.stop="ops.handleRefreshRemoteStatus(project.id)"
    />
    <div
      v-for="r in remoteRows"
      :key="r.key"
      class="gp-remote-item active"
      :class="{ 'gp-remote-item--clickable': !!r.badge }"
      :role="r.badge ? 'button' : undefined"
      :tabindex="r.badge ? 0 : undefined"
      :title="r.badge ? i18n.remoteCommitsOpenHint : undefined"
      @click.stop="openCommits(r.key)"
      @keydown.enter.self.stop.prevent="openCommits(r.key)"
      @keydown.space.self.stop.prevent="openCommits(r.key)"
    >
      <Icon
        :icon="r.icon"
        height="12"
      />
      <span>{{ project[r.remoteProp] }}</span>
      <!-- 推送状态徽章（配色由共享 Tag 的 variant 承担）。
           behind 徽章悬停给出行动建议（原整行警告条已合并至此，title 经 Tag 根元素 attr 透传生效）；
           整行在有徽章时可点击，打开「远程差异提交」明细（不知远程提交了什么时的入口） -->
      <Tag
        v-if="r.badge"
        class="gp-status-badge"
        :variant="r.badge.variant"
        size="xsmall"
        :content="r.badge.label"
        :title="r.badge.title"
      />
      <!-- 只刷这一个平台：只 fetch 该远程，其它平台的快照保持不动（整卡刷新仍看标题行的刷新按钮） -->
      <Button
        class="gp-remote-refresh"
        :class="{ 'gp-remote-refresh--busy': (remotePlatformLoading[r.key] ?? 0) > 0 }"
        variant="ghost"
        size="xsmall"
        dense
        icon="refresh"
        :loading="(remotePlatformLoading[r.key] ?? 0) > 0"
        :title="i18n.refreshRemotePlatform"
        :aria-label="i18n.refreshRemotePlatform"
        @click.stop="ops.refreshRemotePlatform(project.id, r.key)"
      />
    </div>
  </div>

</template>

<script setup lang="ts">
// gitPush 项目卡片远程状态区（已配置远程列表 + 状态徽章；behind 行动建议并入徽章悬停提示）
import type { GitProject, PlatformKey } from "../../types"
import { Icon } from "@iconify/vue"
import { computed } from "vue"
import { REMOTES, REMOTE_SYNC_VARIANT } from "../../types"
import { useCardServices } from "../../composables/useCardServices"
import Button from "@/components/Button.vue"
import Tag from "@/components/Tag.vue"

const props = defineProps<{
  project: GitProject
}>()

const emit = defineEmits<{
  /** 点击有同步徽章的远程行：父层打开「远程差异提交」弹窗（只读明细 + 分叉时合并入口） */
  openCommits: [key: PlatformKey]
}>()

const { services, remoteStatusLoading, remotePlatformLoading } = useCardServices(() => props.project)
const { shared, derived, ops } = services
const i18n = shared.i18n

/**
 * 点击有徽章的远程行才打开明细：已同步（无徽章）时没有差异可看，
 * 保持「行不可点」的视觉预期，避免每个远程行都像按钮。
 */
function openCommits(key: PlatformKey) {
  if (!remoteRows.value.find((r) => r.key === key)?.badge) return
  emit("openCommits", key)
}

/** 已配置远程名的行（未配置的整项不显示，避免灰色图标噪音；状态每远程只查一次） */
const remoteRows = computed(() =>
  REMOTES
    .filter((r) => !!props.project[r.remoteProp])
    .map((r) => {
      const view = derived.remoteView(props.project.id, r.key)
      const kind = view.kind
      return {
        ...r,
        // 仅在有徽章文案时构造配色：无状态/已同步的远程不渲染徽章，
        // 因此不再需要 「kind 为空时给个 success」这种不可达兜底
        badge: kind && view.label
          ? {
              label: view.label,
              variant: REMOTE_SYNC_VARIANT[kind],
              // behind 保留行动建议，并与「可点击查看明细」的提示合并到同一个 tooltip：
              // 徽章是用户最先悬停的目标，提示只挂在行上会被徽章自身的 title 挡掉。
              // error 直接把失败原因放进 tooltip，避免「查不到」被当成「已同步」。
              title: kind === "error"
                ? (view.message || i18n.remoteCommitsOpenHint)
                : kind === "behind"
                  ? `${i18n.conflictWarn}\n${i18n.remoteCommitsOpenHint}`
                  : i18n.remoteCommitsOpenHint,
            }
          : null,
      }
    }),
)
</script>

<style lang="scss">
@use "../../styles/CardRemotes.scss";
</style>
