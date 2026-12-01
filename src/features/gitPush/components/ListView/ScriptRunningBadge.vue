<!-- 项目卡片脚本运行角标：运行中数量 + 脚本/PID 提示，点击直达工作区脚本面板 -->
<template>
  <Button
    v-if="runningCount > 0"
    class="gp-script-running"
    variant="ghost"
    size="xsmall"
    dense
    :title="title"
    :aria-label="ariaLabel"
    aria-haspopup="dialog"
    @click.stop="emit('open')"
  >
    <span
      class="gp-script-running-dot"
      aria-hidden="true"
    />
    <span>{{ runningText }}</span>
  </Button>
</template>

<script setup lang="ts">
// 项目卡片脚本运行角标（状态变更信号驱动，不随日志追加重算）
import { computed } from "vue"
import { useScriptSessions } from "../../composables/useScriptSessions"
import Button from "@/components/Button.vue"

const props = defineProps<{
  projectId: string
  i18n: Record<string, any>
}>()

const emit = defineEmits<{
  open: []
}>()

const { statusVersion, store } = useScriptSessions()

const runningSessions = computed(() => {
  void statusVersion.value
  return store.listByProject(props.projectId).filter((s) => s.status === "running")
})

const runningCount = computed(() => runningSessions.value.length)

const runningText = computed(() =>
  String(props.i18n.scriptRunningShort).replace("{0}", String(runningCount.value)),
)

const title = computed(() => [
  String(props.i18n.scriptRunningOpen),
  ...runningSessions.value.map((s) => {
    const pid = s.pid ? ` · PID ${s.pid}` : ""
    return `· ${s.script.label}${pid}`
  }),
].join("\n"))

const ariaLabel = computed(() => `${runningText.value}，${props.i18n.scriptRunningOpen}`)
</script>

<style lang="scss">
@use "../../styles/ScriptRunningBadge.scss";
</style>
