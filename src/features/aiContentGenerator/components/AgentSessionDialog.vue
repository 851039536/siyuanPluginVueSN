<!-- 智能体历史会话弹窗：列出已保存会话，支持恢复 / 删除 / 新建（外壳复用共享 Dialog） -->
<template>
  <Teleport to="body">
    <Dialog
      :visible="true"
      size="medium"
      :header="i18n.agentSessionsTitle"
      :close-label="i18n.dialogClose"
      @update:visible="$emit('close')"
    >
      <div class="agent-sessions">
        <!-- 加载态 -->
        <div
          v-if="loading"
          class="agent-sessions-state"
        >
          <Loader />
        </div>
        <!-- 空态 -->
        <div
          v-else-if="sessions.length === 0"
          class="agent-sessions-state"
        >
          {{ i18n.agentSessionsEmpty }}
        </div>
        <!-- 会话列表 -->
        <ul
          v-else
          class="agent-sessions-list"
        >
          <li
            v-for="session in sessions"
            :key="session.id"
            class="agent-session-item"
          >
            <div class="agent-session-main">
              <span
                class="agent-session-title"
                :title="session.title"
              >{{ session.title }}</span>
              <span class="agent-session-meta">
                {{ formatTime(session.updatedAt) }} · {{ entriesText(session) }}
              </span>
            </div>
            <div class="agent-session-actions">
              <!-- 按钮："恢复" -->
              <Button
                variant="primary"
                outlined
                size="xsmall"
                @click="$emit('restore', session.id)"
              >
                {{ i18n.agentSessionRestore }}
              </Button>
              <!-- 纯图标按钮：删除会话（ariaLabel："删除会话"） -->
              <Button
                variant="ghost"
                size="xsmall"
                icon="delete"
                :aria-label="i18n.agentSessionDelete"
                :title="i18n.agentSessionDelete"
                @click="$emit('remove', session.id)"
              />
            </div>
          </li>
        </ul>
      </div>

      <template #footer>
        <!-- 按钮："关闭" -->
        <Button
          variant="ghost"
          size="xsmall"
          @click="$emit('close')"
        >
          {{ i18n.dialogClose }}
        </Button>
        <!-- 按钮："新会话" -->
        <Button
          variant="primary"
          size="xsmall"
          icon="plus"
          @click="$emit('create')"
        >
          {{ i18n.agentSessionNew }}
        </Button>
      </template>
    </Dialog>
  </Teleport>
</template>

<script setup lang="ts">
import type { StoredAgentSession } from "../agent/session/persistence"
import Button from "@/components/Button.vue"
import Dialog from "@/components/Dialog.vue"
import Loader from "@/components/Loader.vue"

const props = defineProps<{
  i18n: Record<string, string>
  sessions: StoredAgentSession[]
  loading: boolean
}>()

defineEmits<{
  close: []
  restore: [id: string]
  remove: [id: string]
  create: []
}>()

/** 更新时间：本地时间字符串（历史列表只做辅助信息） */
const formatTime = (ts: number): string => {
  if (!Number.isFinite(ts)) return ""
  return new Date(ts).toLocaleString()
}

/** 会话规模：事件条数（模板 {n} 由 i18n 提供） */
const entriesText = (session: StoredAgentSession): string => {
  const template = props.i18n.agentSessionEntries || "{n}"
  return template.replace("{n}", String(session.entries.length))
}
</script>

<style scoped lang="scss">
@use "../styles/AgentSessionDialog.scss" as *;
</style>
