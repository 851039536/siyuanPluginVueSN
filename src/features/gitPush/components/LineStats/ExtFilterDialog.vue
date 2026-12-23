<!-- gitPush 行数统计文件格式过滤配置弹窗：扩展名多选排除列表，应用后下次分析跳过排除格式的文件 -->
<template>
  <Teleport to="body">
    <Dialog
      class="gfe-dialog"
      :visible="true"
      :dismissable-mask="true"
      :close-label="i18n.close"
      @update:visible="emit('close')"
    >
      <template #header="{ headerId }">
        <!-- 弹窗标题："文件格式过滤" -->
        <DialogHeading
          :title="i18n.lineStatsExtFilterTitle"
          :title-id="headerId"
        />
      </template>
      <!-- 说明文字："勾选要排除的文件格式，统计时将跳过这些格式的文件" -->
      <div class="gfe-hint">{{ i18n.lineStatsExtFilterHint }}</div>
      <!-- 操作区：已排除计数 + 全选/清空 -->
      <div class="gfe-actions">
        <span class="gfe-count">{{ i18n.lineStatsExtSelectedCount.replace("{0}", String(draft.length)) }}</span>
        <Button
          variant="primary"
          :outlined="true"
          size="xsmall"
          @click="selectAll"
        >{{ i18n.lineStatsExtSelectAll }}</Button>
        <Button
          variant="primary"
          :outlined="true"
          size="xsmall"
          @click="clearAll"
        >{{ i18n.lineStatsExtClearAll }}</Button>
      </div>
      <!-- 扩展名多选网格（共享 Checkbox 数组模式：v-model 为选中数组） -->
      <div class="gfe-grid">
        <Checkbox
          v-for="ext in LINE_STATS_EXTENSIONS"
          :key="ext"
          v-model="draft"
          :value="ext"
          size="xsmall"
        >
          <span class="gfe-ext-name">{{ ext }}</span>
        </Checkbox>
      </div>
      <!-- 底部操作栏：取消 / 应用 -->
      <template #footer>
        <div class="gfe-footer">
          <Button
            variant="ghost"
            :outlined="true"
            size="small"
            @click="emit('close')"
          >{{ i18n.cancel }}</Button>
          <Button
            variant="primary"
            size="small"
            @click="apply"
          >{{ i18n.lineStatsExtApply }}</Button>
        </div>
      </template>
    </Dialog>
  </Teleport>
</template>

<script setup lang="ts">
// gitPush 行数统计文件格式过滤配置弹窗（扩展名多选排除列表）
import { ref } from "vue"
import Button from "@/components/Button.vue"
import Checkbox from "@/components/Checkbox.vue"
import Dialog from "@/components/Dialog.vue"
import DialogHeading from "@/components/DialogHeading.vue"
import { LINE_STATS_EXTENSIONS } from "../../composables/useCommitAnalysis"

const props = defineProps<{
  i18n: Record<string, any>
  /** 初始选中的扩展名（父以 v-if 挂载，每次打开为新实例） */
  selected: string[]
}>()

const emit = defineEmits<{
  close: []
  apply: [exts: string[]]
}>()

/** 临时选中副本（不直接改父数据，确定时统一 emit） */
const draft = ref<string[]>([...props.selected])

/** 选中全部预定义扩展名（即排除所有常见格式，仅统计未知格式文件） */
function selectAll() {
  draft.value = [...LINE_STATS_EXTENSIONS]
}

/** 清空所有选择（等价于不过滤所有文件） */
function clearAll() {
  draft.value = []
}

/** 应用过滤：回传选中列表并关闭 */
function apply() {
  emit("apply", [...draft.value])
}

</script>

<style lang="scss">
@use "../../styles/ExtFilterDialog.scss";
</style>
