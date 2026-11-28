<!-- 设置分区 - 发布标准说明（书签语义与统计口径） -->
<template>
  <div class="publish-standard">
    <p class="publish-standard__intro">
      {{ i18n.standardIntro }}
    </p>
    <ul class="publish-standard__list">
      <li
        v-for="row in rows"
        :key="row.key"
        class="publish-standard__row"
      >
        <Tag
          class="publish-standard__tag"
          size="xsmall"
          :variant="row.variant"
        >
          {{ row.label }}
        </Tag>
        <span class="publish-standard__desc">{{ row.desc }}</span>
      </li>
    </ul>
    <p class="publish-standard__note">
      {{ i18n.standardNote }}
    </p>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue"
import Tag from "@/components/Tag.vue"
import type { DocI18n } from "../../types/index"

interface Props {
  /** docAnalysis 分片 i18n（发布标准说明文案） */
  i18n: DocI18n
}

const props = defineProps<Props>()

interface StandardRow {
  key: string
  label: string
  desc: string
  variant: "warning" | "info" | "success" | "secondary"
}

/** 发布标准行（文案全部取自 i18n，与原面板底部提示语义一致） */
const rows = computed<StandardRow[]>(() => [
  {
    key: "pending",
    label: props.i18n.standardPendingLabel,
    desc: props.i18n.standardPendingDesc,
    variant: "warning",
  },
  {
    key: "published",
    label: props.i18n.standardPublishedLabel,
    desc: props.i18n.standardPublishedDesc,
    variant: "info",
  },
  {
    key: "none-1",
    label: props.i18n.standardNoneLabel,
    desc: props.i18n.standardNoneDesc1,
    variant: "secondary",
  },
  {
    key: "none-2",
    label: props.i18n.standardNoneLabel,
    desc: props.i18n.standardNoneDesc2,
    variant: "secondary",
  },
  {
    key: "category",
    label: props.i18n.standardCategoryLabel,
    desc: props.i18n.standardCategoryDesc,
    variant: "success",
  },
])
</script>

<style lang="scss" scoped>
@use "../../styles/PublishStandardSection.scss";
</style>
