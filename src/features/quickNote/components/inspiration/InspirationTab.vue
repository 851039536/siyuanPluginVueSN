<!-- 速记 — 灵感 Tab（新增表单 + 标签筛选 + 灵感列表） -->
<template>
  <section class="panel-section">
    <!-- 灵感新增表单 + 标签筛选栏 -->
    <InspirationForm
      :all-tags="allTags"
      :active-tag="activeTag"
      :i18n="i18n"
      :polishing="polishing"
      :polish="polish"
      @add="inspirations.add"
      @select-tag="handleSelectTag"
    />
    <div class="insp-list">
      <!-- 空态提示（区分「暂无灵感」与「当前标签下无结果」，后者提供清除筛选入口） -->
      <EmptyState
        v-if="filteredInspirations.length === 0"
        icon="sparkles"
        :text="activeTag === null ? i18n.inspEmpty : i18n.inspEmptyTag"
        :action-label="activeTag === null ? undefined : i18n.clearFilter"
        @action="handleSelectTag(null)"
      />
      <InspirationItem
        v-for="item in filteredInspirations"
        :key="item.id"
        :item="item"
        :i18n="i18n"
        :polishing="polishing"
        :polish="polish"
        @update="(content, tags) => handleInspUpdate(item.id, content, tags)"
        @remove="handleInspRemove(item.id)"
        @filter-tag="handleSelectTag"
      />
    </div>
  </section>
</template>

<script setup lang="ts">
import type { PolishFn } from "../../composables/useAiPolish"
import type { ConfirmDialogApi } from "../../composables/useConfirmDialog"
import type { InspirationsApi } from "../../composables/useInspirations"
/**
 * 速记功能 — 灵感 Tab
 * 灵感新增表单 + 标签筛选栏 + 灵感列表；标签筛选状态由 inspirations composable 持有，
 * 删除/更新直达 composable，编辑态由 InspirationItem 自管理；
 * AI 润色函数由父层注入并透传给表单与各条目（子组件不自行创建 composable）
 */
import type { QuickNoteI18n } from "../../types"
import EmptyState from "../common/EmptyState.vue"
import InspirationForm from "./InspirationForm.vue"
import InspirationItem from "./InspirationItem.vue"

const props = defineProps<{
  i18n: QuickNoteI18n
  inspirations: InspirationsApi
  /** AI 润色进行中（透传表单与条目） */
  polishing: boolean
  /** AI 润色函数（透传表单与条目） */
  polish: PolishFn
  /** 删除确认弹窗（父层单实例，本组件只调用 open） */
  confirm: ConfirmDialogApi
}>()

const inspirations = props.inspirations

/** 全量标签（供筛选栏渲染） */
const allTags = inspirations.allTags
/** 当前选中标签（null = 全部） */
const activeTag = inspirations.activeTag
/** 当前筛选结果 */
const filteredInspirations = inspirations.filteredInspirations

/** 删除灵感（经父层确认弹窗二次确认） */
const handleInspRemove = (id: string): void => {
  props.confirm.open({
    header: props.i18n.deleteConfirm,
    acceptLabel: props.i18n.delete,
    rejectLabel: props.i18n.cancel,
    onConfirm: () => {
      inspirations.remove(id)
    },
  })
}

/** 切换筛选标签 */
const handleSelectTag = (tag: string | null): void => {
  inspirations.activeTag.value = tag
}

/** 保存灵感编辑（内容 + 原始标签输入） */
const handleInspUpdate = (id: string, content: string, tags: string): void => {
  inspirations.update(id, {
    content,
    tags,
  })
}
</script>

<style scoped lang="scss">
@use "../../styles/utilities.scss";
</style>
