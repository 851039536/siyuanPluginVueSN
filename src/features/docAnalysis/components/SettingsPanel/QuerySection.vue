<!-- 文档分析功能 - 设置弹窗查询默认分区（隐藏零值/默认笔记本/默认排序） -->
<template>
  <section class="settings-section">
    <!-- 隐藏零值行开关 -->
    <div class="settings-row">
      <span class="settings-row-label">{{ i18n.hideZero }}</span>
      <Switch
        :model-value="hideZero"
        size="xsmall"
        :label="i18n.hideZeroLabel"
        @update:model-value="onHideZero"
      />
    </div>

    <!-- 默认笔记本 -->
    <div class="settings-row">
      <span class="settings-row-label">{{ i18n.defaultNotebook }}</span>
      <!-- 下拉：共享 Select（纯受控，显示全取 modelValue ⇒ handler 内回写 ref） -->
      <Select
        class="settings-select-field"
        :model-value="notebookId"
        :options="notebookOptions"
        size="xsmall"
        :aria-label="i18n.defaultNotebook"
        @update:model-value="onNotebookId"
      />
    </div>

    <!-- 默认排序字段与方向 -->
    <div class="settings-row">
      <span class="settings-row-label">{{ i18n.defaultSort }}</span>
      <Select
        class="settings-select-field"
        :model-value="sortField"
        :options="sortOptions"
        size="xsmall"
        :aria-label="i18n.defaultSort"
        @update:model-value="onSortField"
      />
      <Select
        class="settings-select-field settings-select-field--small"
        :model-value="sortOrder"
        :options="sortOrderOptions"
        size="xsmall"
        :aria-label="i18n.sortOrder"
        @update:model-value="onSortOrder"
      />
    </div>
  </section>
</template>

<script setup lang="ts">
import type {
  DocI18n,
  NotebookInfo,
  SortField,
  SortOrder,
} from "../../types/index"
import { computed } from "vue"
import Select from "@/components/Select.vue"
import Switch from "@/components/Switch.vue"
import { SORT_FIELD_OPTIONS } from "../../types/index"
import { resolveI18n } from "../../utils/docI18n"
import { normalizeSelectValue, notebookSelectOptions } from "../../utils/selectOptions"

interface Props {
  notebooks: NotebookInfo[]
  /** docAnalysis 分片 i18n（查询默认项文案） */
  i18n: DocI18n
}

const props = defineProps<Props>()

/** 四组受控配置（v-model:xxx，编辑副本，统一保存时生效） */
const hideZero = defineModel<boolean>("hideZero", { required: true })
const notebookId = defineModel<string>("notebookId", { required: true })
const sortField = defineModel<SortField>("sortField", { required: true })
const sortOrder = defineModel<SortOrder>("sortOrder", { required: true })

/** 排序方向选项（与 SortOrder 联合类型编译期绑定） */
const sortOrderOptions = computed<{ value: SortOrder, label: string }[]>(() => [
  {
    value: "asc",
    label: props.i18n.ascending,
  },
  {
    value: "desc",
    label: props.i18n.descending,
  },
])

/** 排序字段选项（元数据持 i18n 键，此处解析为显示文案） */
const sortOptions = computed(() =>
  SORT_FIELD_OPTIONS.map((opt) => ({ value: opt.value, label: resolveI18n(props.i18n, opt.labelKey) })),
)

/** 笔记本选项：空串代表"全部笔记本"（与 FilterOptions.notebookId 的空值语义一致） */
const notebookOptions = computed(() => notebookSelectOptions(props.notebooks))

function onHideZero(value: boolean) {
  hideZero.value = value
}

function onNotebookId(value: string | number | boolean | null) {
  notebookId.value = normalizeSelectValue(value)
}

function onSortField(value: string | number | boolean | null) {
  sortField.value = normalizeSelectValue(value) as SortField
}

function onSortOrder(value: string | number | boolean | null) {
  sortOrder.value = normalizeSelectValue(value) as SortOrder
}
</script>

<style lang="scss" scoped>
@use "../../styles/QuerySection.scss";
</style>
