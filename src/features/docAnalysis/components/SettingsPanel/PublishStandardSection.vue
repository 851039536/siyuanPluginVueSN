<!-- 设置分区 - 发布标准说明（书签语义与统计口径） -->
<template>
  <div class="publish-standard">
    <p class="publish-standard__intro">
      书签用于标记文档的发布状态，统计口径与平台判定均以此为准：
    </p>
    <ul class="publish-standard__list">
      <li
        v-for="row in ROWS"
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
      提示：「已发布」状态下需重新设置分类书签（如 C#），否则不计入已发布分类统计。
    </p>
  </div>
</template>

<script setup lang="ts">
import Tag from "@/components/Tag.vue"

interface StandardRow {
  key: string
  label: string
  desc: string
  variant: "warning" | "info" | "success" | "secondary"
}

/** 发布标准行（与原面板底部提示内容一致） */
const ROWS: StandardRow[] = [
  { key: "pending", label: "待发布", desc: "调整好的文章，等待发布", variant: "warning" },
  { key: "published", label: "已发布", desc: "发布完成后需重新区分书签，如：已发布 → C#", variant: "info" },
  { key: "none-1", label: "无", desc: "无需理会操作", variant: "secondary" },
  { key: "none-2", label: "无", desc: "暂未分类的文档，不计入统计数据", variant: "secondary" },
  { key: "category", label: "其他描述", desc: "如 JS、C#、API 等：属于已发布并已完成分类处理", variant: "success" },
]
</script>

<style lang="scss" scoped>
@use "../../styles/PublishStandardSection.scss";
</style>
