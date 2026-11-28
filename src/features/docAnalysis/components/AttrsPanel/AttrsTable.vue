<!-- 属性对话框 - 属性表格（YAML 折叠 / 单值复制） -->
<template>
  <section class="attrs-table">
    <div class="attr-row attr-head">
      <div class="attr-key">属性</div>
      <div class="attr-value">值</div>
    </div>
    <div
      v-for="item in items"
      :key="item.key"
      class="attr-row"
    >
      <div class="attr-key">
        {{ item.label }}
      </div>
      <div class="attr-value">
        <template v-if="item.isYaml">
          <Button
            class="yaml-toggle"
            variant="ghost"
            size="xsmall"
            dense
            :icon="expandedYaml.has(item.key) ? 'chevronDown' : 'chevronRight'"
            @click="toggleYaml(item.key)"
          >
            <span class="yaml-label">YAML 内容</span>
            <span class="yaml-size">({{ countYamlLines(item.value) }} 行)</span>
          </Button>
          <pre
            v-if="expandedYaml.has(item.key)"
            class="yaml-content"
          >{{ item.value }}</pre>
        </template>
        <template v-else>
          <span
            v-if="item.value"
            class="attr-text"
          >{{ item.value }}</span>
          <span
            v-else
            class="attr-empty"
          >—</span>
          <Button
            v-if="item.value && COPYABLE_ATTR_KEYS.has(item.key)"
            class="attr-copy-btn"
            variant="ghost"
            size="xsmall"
            dense
            icon="copy"
            title="复制值"
            @click="copyValue(item.value)"
          />
        </template>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import type { AttrDisplayItem } from "../../types/index"
import { ref, watch } from "vue"
import Button from "@/components/Button.vue"
import { copyToClipboard } from "@/utils/domUtils"
import { COPYABLE_ATTR_KEYS } from "../../utils/attrsDisplay"

interface Props {
  items: AttrDisplayItem[]
  /** 当前文档 id（切换时重置 YAML 折叠状态） */
  docId: string
}

const props = defineProps<Props>()

/** 展开的 YAML 项 key 集合 */
const expandedYaml = ref(new Set<string>())

function toggleYaml(key: string) {
  const next = new Set(expandedYaml.value)
  if (next.has(key)) {
    next.delete(key)
  }
  else {
    next.add(key)
  }
  expandedYaml.value = next
}

/** 切换文档时重置 YAML 折叠状态，避免跨文档残留 */
watch(() => props.docId, () => {
  expandedYaml.value = new Set()
})

function countYamlLines(value: string): number {
  return value.split("\n").length
}

function copyValue(value: string) {
  void copyToClipboard(value)
}
</script>

<style lang="scss" scoped>
@use "../../styles/AttrsPanelTable.scss";
</style>
