<!-- gitPush 主推送按钮（推送全部 / 推送中切换为取消；操作栏与手风琴摘要共用） -->
<template>
  <!-- 推送全部（主操作；无待推送提交时禁用，并在 tooltip 说明原因） -->
  <Button
    v-if="!derived.isPushing(project.id)"
    class="gp-action-btn"
    variant="primary"
    size="xsmall"
    dense
    :loading="busy"
    :disabled="!hasAnyRemote(project) || derived.isPulling(project.id) || !pushStatus?.needsPush"
    :title="title"
    @click.stop="handlePushAll"
  >
    {{ busy ? i18n.preflightChecking : i18n.pushAll }}
  </Button>
  <!-- 推送中：主操作切换为取消 -->
  <Button
    v-else
    class="gp-action-btn"
    variant="danger"
    size="xsmall"
    dense
    @click.stop="ops.cancelPush(project.id)"
  >
    {{ i18n.cancel }}
  </Button>
</template>

<script setup lang="ts">
// gitPush 主推送按钮（推送全部 / 取消推送；状态派生与操作经 useCardServices 注入）
import type { GitProject } from "../../types"
import { computed, ref } from "vue"
import { hasAnyRemote } from "../../utils"
import { useCardServices } from "../../composables/useCardServices"
import Button from "@/components/Button.vue"

const props = defineProps<{ project: GitProject }>()

const { services, pushStatus } = useCardServices(() => props.project)
const { shared, derived, ops } = services
const i18n = shared.i18n

/**
 * 点击后到进入推送进度之间还有一段「推送前预检」（并行 ls-remote，最长 5s）。
 * 预检期间进度表尚未置位，按钮必须自持忙碌态，否则点击像没反应。
 */
const busy = ref(false)

async function handlePushAll() {
  if (busy.value) return
  busy.value = true
  try {
    await ops.pushToAll(props.project.id)
  } finally {
    busy.value = false
  }
}

/**
 * 禁用原因：优先解释「根本没配远程」，其次才是「没有待推送提交」。
 * 只报后者会让「仓库链接填了、但 Git 远程映射没落库」的项目看起来像已同步，
 * 这是用户实际踩过的坑（灰按钮 + 没有任何可用操作）。
 */
const disabledHint = computed(() => {
  if (!hasAnyRemote(props.project)) {
    return i18n.pushAllNoRemote
  }
  return pushStatus.value && !pushStatus.value.needsPush ? i18n.pushAllNoPending : undefined
})

/**
 * 按钮 tooltip：禁用原因优先；可点时若「待推送由其它分支贡献」，说明本次会一并推送全部分支，
 * 避免用户以为是当前分支的 ↑N（徽章口径仍是当前分支）。
 */
const title = computed(() =>
  disabledHint.value
  ?? (pushStatus.value?.needsPushAny ? i18n.pushAllAnyBranchHint : undefined),
)
</script>
