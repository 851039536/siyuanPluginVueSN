<!-- 面包屑地址栏 — 返回上级 + bucket 根 + 路径分段导航 + 条目计数/刷新 -->
<template>
  <div class="fm-breadcrumb-bar">
    <div class="fm-breadcrumb-left">
      <!-- 按钮提示："返回上级" -->
      <Button
        v-if="!isAtRoot"
        variant="ghost"
        size="xsmall"
        icon="back"
        :icon-size="14"
        :title="i18n.up"
        @click="emit('navigateUp')"
      />
      <FmPathNav
        :root-label="bucketLabel"
        :root-title="i18n.backToRoot"
        :path-segments="pathSegments"
        @root="emit('navigateSegment', -1)"
        @navigate="emit('navigateSegment', $event)"
      />
    </div>

    <div class="fm-breadcrumb-actions">
      <!-- 条目计数："N 项" -->
      <span
        v-if="itemCount > 0"
        class="fm-item-count"
      >{{ itemCount }} {{ i18n.itemsUnit }}</span>
      <!-- 按钮提示："刷新" -->
      <Button
        variant="ghost"
        size="xsmall"
        icon="refresh"
        :icon-size="13"
        :loading="loading"
        :title="i18n.refresh"
        @click="emit('refresh')"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import type { S3FileManagerI18n } from "../types"
import Button from "@/components/Button.vue"
import FmPathNav from "./FmPathNav.vue"

interface Props {
  pathSegments: string[]
  bucketLabel: string
  isAtRoot: boolean
  loading: boolean
  itemCount: number
  i18n: S3FileManagerI18n
}

defineProps<Props>()

const emit = defineEmits<{
  navigateUp: []
  navigateSegment: [index: number]
  refresh: []
}>()
</script>

<style scoped lang="scss">
@use "../styles/FmBreadcrumb.scss";
</style>
