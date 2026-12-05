<!-- 引用详情弹窗：按文档分组展示引用块，点击跳转 -->
<template>
  <Teleport to="body">
    <div
      class="rm-refs"
      @click.self="onClose"
    >
      <div class="rm-refs__panel">
        <div class="rm-refs__header">
          <div class="rm-refs__titles">
            <span class="rm-refs__title">{{ i18n.referencesTitle }}</span>
            <span
              class="rm-refs__path"
              :title="path"
            >{{ path }}</span>
          </div>
          <button
            class="rm-refs__close"
            :title="i18n.cancel"
            @click="onClose"
          >
            <IconWrapper
              name="close"
              :size="14"
            />
          </button>
        </div>

        <div class="rm-refs__body">
          <div
            v-if="loading"
            class="rm-refs__empty"
          >
            {{ i18n.loading }}
          </div>
          <div
            v-else-if="refs.length === 0"
            class="rm-refs__empty"
          >
            {{ i18n.noReferences }}
          </div>
          <template v-else>
            <div
              v-if="degraded"
              class="rm-refs__degraded"
            >
              {{ i18n.catalogDegraded }}
            </div>
            <div
              v-for="group in groups"
              :key="group.title"
              class="rm-refs__group"
            >
              <div
                class="rm-refs__doc"
                :title="group.title"
              >
                {{ group.title }}
                <span class="rm-refs__doc-count">{{ group.items.length }}</span>
              </div>
              <button
                v-for="ref in group.items"
                :key="`${ref.blockId}-${ref.type}`"
                class="rm-refs__item"
                @click="onOpenBlock(ref.blockId)"
              >
                <span class="rm-refs__type">{{ typeLabel(ref.type) }}</span>
                <span class="rm-refs__snippet">{{ ref.snippet || ref.blockId }}</span>
              </button>
            </div>
          </template>
        </div>

          <div class="rm-refs__footer">
            <span class="rm-refs__count">{{ i18n.refCountLabel }}: {{ refs.length }}</span>
            <div class="rm-refs__actions">
              <button
                v-if="!deep"
                class="rm-refs__btn"
                :disabled="deepScanning"
                :title="i18n.deepScanHint"
                @click="onDeepScan"
              >
                {{ deepScanning ? i18n.loading : i18n.deepScan }}
              </button>
              <button
                class="rm-refs__btn"
                @click="onClose"
              >
                {{ i18n.cancel }}
              </button>
            </div>
          </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import type {
  AssetReferenceView,
  ResourceManagerI18n,
} from "../types"
import { computed } from "vue"
import IconWrapper from "@/components/IconWrapper.vue"

interface Props {
  i18n: ResourceManagerI18n
  path: string
  refs: AssetReferenceView[]
  loading: boolean
  /** 是否走了降级查询（可能漏掉属性视图/PDF 标注） */
  degraded: boolean
  /** 是否已做过深度扫描（覆盖属性视图/PDF 标注） */
  deep: boolean
  deepScanning: boolean
  onClose: () => void
  onOpenBlock: (blockId: string) => void
  onDeepScan: () => void
}

const props = defineProps<Props>()

/** 按文档分组（优先 hPath，缺失退回 blockId） */
const groups = computed(() => {
  const map = new Map<string, AssetReferenceView[]>()
  for (const ref of props.refs) {
    const key = ref.hPath || ref.docPath || ref.rootId || ref.blockId
    const list = map.get(key) ?? []
    list.push(ref)
    map.set(key, list)
  }
  return [...map.entries()].map(([title, items]) => ({
    title,
    items,
  }))
})

function typeLabel(type: AssetReferenceView["type"]): string {
  if (type === "attribute") return props.i18n.referenceTypeAttribute
  if (type === "block") return props.i18n.referenceTypeBlock
  return props.i18n.referenceTypeOther
}
</script>

<style scoped lang="scss">
@use "../styles/AssetReferences.scss";
</style>
