<!-- 路径导航 — 主面包屑与移动/复制目标弹窗共用（根节点 + 分段跳转） -->
<template>
  <div class="fm-path">
    <Button
      variant="ghost"
      text
      size="xsmall"
      icon="s3FileManager"
      :icon-size="11"
      :title="rootTitle || rootLabel"
      @click="emit('root')"
    >
      {{ rootLabel }}
    </Button>
    <template
      v-for="(segment, index) in pathSegments"
      :key="index"
    >
      <IconWrapper
        class="fm-path-sep"
        name="chevronRight"
        :size="10"
      />
      <Button
        variant="ghost"
        text
        size="xsmall"
        :title="segment"
        @click="emit('navigate', index)"
      >
        {{ segment }}
      </Button>
    </template>
  </div>
</template>

<script setup lang="ts">
import Button from "@/components/Button.vue"
import IconWrapper from "@/components/IconWrapper.vue"

interface Props {
  rootLabel: string
  rootTitle?: string
  pathSegments: string[]
}

defineProps<Props>()

const emit = defineEmits<{
  root: []
  navigate: [index: number]
}>()
</script>

<style scoped lang="scss">
@use "../styles/FmPathNav.scss";
</style>
