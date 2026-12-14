<!-- gitPush 仓库清理「不可达对象」口径说明 + 旧历史回收入口（说明行 / 错误条 / 确认弹窗） -->
<template>
  <div class="grcp-orphan">
    <p
      class="grcp-orphan-note"
      :title="note"
    >{{ note }}</p>
    <Button
      variant="ghost"
      size="xsmall"
      dense
      icon="eraser"
      :loading="reclaiming"
      :disabled="busy"
      :title="i18n.repoCleanReclaimTip"
      @click="confirmVisible = true"
    >{{ reclaiming ? i18n.repoCleanReclaimRunning : i18n.repoCleanReclaimRun }}</Button>
  </div>
  <p
    v-if="reclaimError"
    class="grcp-orphan-error"
  >{{ reclaimError }}</p>

  <!-- 回收不可逆（reflog 清空后旧提交找不回）：确认弹窗放 body 下，避免被面板裁剪 -->
  <Teleport to="body">
    <ConfirmDialog
      :visible="confirmVisible"
      :header="i18n.repoCleanReclaimConfirmTitle"
      :message="i18n.repoCleanReclaimConfirmMessage"
      :accept-label="i18n.repoCleanReclaimRun"
      :reject-label="i18n.cancel"
      :accept-loading="reclaiming"
      @confirm="doReclaim"
      @cancel="confirmVisible = false"
      @update:visible="confirmVisible = $event"
    />
  </Teleport>
</template>

<script setup lang="ts">
// gitPush 仓库清理「不可达对象」说明行：从 RepoCleanSummary 抽出。
//
// 为什么单独成组件：概览组件只该回答「这个仓库多大、有没有大文件」；而这一块是
// 「打包体积为什么和列表对不上」的口径补丁 + 一个不可逆写操作（含确认弹窗与执行态）。
// 两者生命周期与测试关注点都不同，混在一起会让概览组件再次长成「什么都管」。
import { computed, ref } from "vue"
import Button from "@/components/Button.vue"
import ConfirmDialog from "@/components/ConfirmDialog.vue"
import { fmtTemplate } from "../../utils/i18nFormat"

const props = defineProps<{
  i18n: Record<string, any>
  /** 不可达对象数（objectCount - reachableObjectCount，调用方已 clamp） */
  count: number
  /** 不可达对象占对象总数的百分比（四舍五入） */
  sharePct: number
  /** 回收进行中 */
  reclaiming: boolean
  /** 其它扫描/复核进行中（含回收自身）：此时入口禁用，避免「点了没反应」 */
  busy: boolean
  /** 上一次回收失败说明（空串 = 无失败） */
  reclaimError: string
}>()

const emit = defineEmits<{
  /** 用户在确认弹窗里点了回收 */
  reclaim: []
}>()

/** 确认弹窗开关（回收不可逆，必须二次确认） */
const confirmVisible = ref(false)

/** 说明文案：把「打包体积 / 对象数 / 引用不到的历史」的关系写成一句话 */
const note = computed(() =>
  fmtTemplate(String(props.i18n.repoCleanOrphanNote ?? ""), props.count, props.sharePct))

/** 确认回收：先关弹窗（ConfirmDialog 不自动关闭），再交给父面板执行 */
function doReclaim(): void {
  confirmVisible.value = false
  emit("reclaim")
}
</script>

<style lang="scss">
@use "../../styles/RepoCleanOrphanNote.scss";
</style>
