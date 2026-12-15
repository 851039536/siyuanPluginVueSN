<!-- 属性对话框 - 属性表格（YAML 折叠 / 单值复制） -->
<template>
  <section class="attrs-table">
    <div class="attr-row attr-head">
      <div class="attr-key">{{ i18n.attrColumnKey }}</div>
      <div class="attr-value">{{ i18n.attrColumnValue }}</div>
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
            <span class="yaml-label">{{ i18n.yamlContent }}</span>
            <span class="yaml-size">{{ yamlLinesText(item.value) }}</span>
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
            :title="i18n.copyValue"
            @click="copyValue(item.value)"
          />
        </template>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import type { AttrDisplayItem, DocI18n } from "../../types/index"
import { showMessage } from "siyuan"
import { ref, watch } from "vue"
import Button from "@/components/Button.vue"
import { copyToClipboard } from "@/utils/domUtils"
import { COPYABLE_ATTR_KEYS } from "../../utils/attrsDisplay"

interface Props {
  items: AttrDisplayItem[]
  /** 当前文档 id（切换时重置 YAML 折叠状态） */
  docId: string
  /** docAnalysis 分片 i18n（表头/YAML 折叠文案） */
  i18n: DocI18n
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

/** YAML 行数文案（"({count} 行)"） */
function yamlLinesText(value: string): string {
  return (props.i18n.yamlLines || "").replace("{count}", String(countYamlLines(value)))
}

async function copyValue(value: string) {
  const copied = await copyToClipboard(value)
  if (!copied) showMessage(props.i18n.publishClipboardFailed, 3000, "error")
}
</script>

<style lang="scss" scoped>
@use "../../styles/AttrsPanelTable.scss";
</style>
