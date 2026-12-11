<!-- gitPush 项目卡片远程仓库状态（远程列表 + 推送状态徽章，数据经 useCardServices 注入） -->
<template>
  <!-- 远程仓库状态（未配置任何远程时整行隐藏，避免只剩标签和刷新按钮的空行） -->
  <div
    v-if="remoteRows.length"
    class="gp-remotes"
  >
    <span class="gp-remotes-label">{{ i18n.remotesLabel }}</span>
    <!-- 刷新远程：图标直接刷新全部平台；右侧小箭头展开「只刷某个平台」菜单。
         选择放在菜单里而不是每行一个按钮：远程行是只读状态区，逐行按钮会拉开行距且只能悬停发现。 -->
    <div class="gp-inline-menu-wrap gp-menu-wrap gp-remotes-refresh">
      <Button
        class="gp-section-refresh"
        variant="ghost"
        size="xsmall"
        dense
        icon="refresh"
        :loading="remoteStatusLoading || anyPlatformRefreshing"
        :title="i18n.refreshRemoteStatus"
        @click.stop="ops.handleRefreshRemoteStatus(project.id)"
      />
      <!-- 只有一个平台时「只刷它」与「全部平台」等价，箭头与菜单都没有存在意义 -->
      <template v-if="remoteRows.length > 1">
        <Button
          class="gp-remotes-refresh-caret"
          variant="ghost"
          size="xsmall"
          dense
          icon="chevronDown"
          :icon-size="10"
          :title="i18n.refreshRemotesMenu"
          :aria-label="i18n.refreshRemotesMenu"
          aria-haspopup="menu"
          :aria-expanded="openMenu === 'refresh'"
          @click.stop="toggleMenu('refresh')"
        />
        <MenuPopover
          v-if="openMenu === 'refresh'"
          class="gp-inline-menu-popover"
          :aria-label="i18n.refreshRemotesMenu"
        >
          <button
            class="gp-inline-menu-item"
            role="menuitem"
            :disabled="remoteStatusLoading"
            :title="i18n.refreshRemoteStatus"
            @click="refreshAllFromMenu"
          >
            <Icon
              icon="mdi:cloud-refresh-outline"
              height="12"
            />
            <span>{{ i18n.refreshAllPlatforms }}</span>
          </button>
          <div
            class="gp-inline-menu-divider"
            role="separator"
          />
          <button
            v-for="r in remoteRows"
            :key="`refresh-${r.key}`"
            class="gp-inline-menu-item gp-inline-menu-item--muted"
            role="menuitem"
            :disabled="(remotePlatformLoading[r.key] ?? 0) > 0"
            :title="i18n.refreshRemotePlatform"
            @click="refreshPlatformFromMenu(r.key)"
          >
            <Icon
              :icon="r.icon"
              height="12"
            />
            <span>{{ r.label }}</span>
          </button>
        </MenuPopover>
      </template>
    </div>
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
import { useCardMenu } from "../../composables/useCardMenu"
import Button from "@/components/Button.vue"
import Tag from "@/components/Tag.vue"
import MenuPopover from "../common/MenuPopover.vue"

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

// 刷新菜单与拉取 / 推送 / 平台菜单共用同一互斥状态（打开一个会关掉另一个）
const { openMenu, toggleMenu } = useCardMenu()

/** 本项目是否有平台在单刷：主刷新图标也转起来，菜单关闭后仍能看到进度 */
const anyPlatformRefreshing = computed(() => Object.keys(remotePlatformLoading.value).length > 0)

/**
 * 点击有徽章的远程行才打开明细：已同步（无徽章）时没有差异可看，
 * 保持「行不可点」的视觉预期，避免每个远程行都像按钮。
 */
function openCommits(key: PlatformKey) {
  if (!remoteRows.value.find((r) => r.key === key)?.badge) return
  emit("openCommits", key)
}

/** 菜单里的「全部平台」：先关菜单再发起（进度由主图标承担） */
function refreshAllFromMenu() {
  openMenu.value = null
  ops.handleRefreshRemoteStatus(props.project.id)
}

/** 菜单里的某个平台：只 fetch 该远程，其余平台快照保持不变 */
function refreshPlatformFromMenu(key: PlatformKey) {
  openMenu.value = null
  void ops.refreshRemotePlatform(props.project.id, key)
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
