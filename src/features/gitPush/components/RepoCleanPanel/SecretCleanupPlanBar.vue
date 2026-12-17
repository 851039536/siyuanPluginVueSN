<!-- 敏感信息清理计划栏：只在有草稿时出现；执行前必须进向导核对影响范围 -->
<template>
  <div class="grcp-secret-planbar">
    <div class="grcp-secret-planbar-text">
      <Icon
        icon="mdi:clipboard-text-outline"
        height="14"
      />
      <span class="grcp-secret-planbar-title">{{ i18n.repoCleanSecretPlanTitle }}</span>
      <span>{{ fmtTemplate(i18n.repoCleanSecretPlanCount, count) }}</span>
      <span v-if="replaceCount > 0">{{ fmtTemplate(i18n.repoCleanSecretPlanReplace, replaceCount) }}</span>
      <span v-if="deleteCount > 0">{{ fmtTemplate(i18n.repoCleanSecretPlanDelete, deleteCount) }}</span>
      <span
        v-if="invalidCount > 0"
        class="grcp-secret-planbar-error"
      >{{ fmtTemplate(i18n.repoCleanSecretPlanInvalid, invalidCount) }}</span>
    </div>
    <div class="grcp-secret-planbar-actions">
      <Button
        variant="ghost"
        size="xsmall"
        dense
        :disabled="busy"
        @click="emit('clear')"
      >{{ i18n.repoCleanSecretPlanClear }}</Button>
      <Button
        variant="primary"
        size="xsmall"
        dense
        icon="databaseRemoveOutline"
        :disabled="busy || count === 0 || invalidCount > 0"
        @click="emit('run')"
      >{{ i18n.repoCleanSecretPlanReview }}</Button>
    </div>
  </div>
</template>

<script setup lang="ts">
// 敏感信息清理计划栏（内存草稿的只读摘要 + 进入向导入口）
import { Icon } from "@iconify/vue"
import { fmtTemplate } from "../../utils/i18nFormat"
import Button from "@/components/Button.vue"

defineProps<{
  i18n: Record<string, any>
  count: number
  replaceCount: number
  deleteCount: number
  invalidCount: number
  busy: boolean
}>()

const emit = defineEmits<{
  clear: []
  run: []
}>()
</script>

<style lang="scss">
@use "../../styles/SecretCleanupPlanBar.scss";
</style>
