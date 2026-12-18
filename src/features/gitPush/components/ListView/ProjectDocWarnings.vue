<!-- gitPush 项目卡片缺失必需文档提示（展开卡片逐项列出，收起摘要压成一条计数徽章） -->
<template>
  <div
    v-if="missing.length"
    class="gp-doc-warnings"
    :class="`gp-doc-warnings--${mode}`"
    role="note"
    :aria-label="fullTitle"
  >
    <Tag
      v-if="mode === 'summary'"
      class="gp-doc-warning"
      size="xsmall"
      variant="warning"
      icon="alertCircleOutline"
      :content="summaryText"
      :title="fullTitle"
    />
    <template v-else>
      <Tag
        v-for="doc in missing"
        :key="doc.variant"
        class="gp-doc-warning"
        size="xsmall"
        variant="warning"
        icon="alertCircleOutline"
        :content="i18n.missingDocFile.replace('{0}', doc.fileName)"
        :title="i18n.missingDocsTitle.replace('{0}', doc.fileName)"
      />
    </template>
  </div>
</template>

<script setup lang="ts">
import type { RequiredRootDoc } from "../../composables/useMarkdownFiles"
import { computed } from "vue"
import Tag from "@/components/Tag.vue"

const props = withDefaults(defineProps<{
  missing: RequiredRootDoc[]
  i18n: Record<string, any>
  /** detail = 展开卡片逐项显示；summary = 手风琴收起行只显示一条计数 */
  mode?: "detail" | "summary"
}>(), {
  mode: "detail",
})

/** 摘要与可访问名称共用的完整缺失清单 */
const fullTitle = computed(() => props.i18n.missingDocsTitle.replace(
  "{0}",
  props.missing.map((doc) => doc.fileName).join("、"),
))

/** 收起行空间有限：保留数量，具体文件名交给提示和可访问名称 */
const summaryText = computed(() => props.i18n.missingDocsCount.replace(
  "{0}",
  String(props.missing.length),
))
</script>

<style lang="scss">
@use "../../styles/ProjectDocWarnings.scss";
</style>
