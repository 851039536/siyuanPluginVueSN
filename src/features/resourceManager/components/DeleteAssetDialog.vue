<!-- 删除确认弹窗：数量/体积统计 + 被引用资源断链警告 + 回收站说明 -->
<template>
  <Teleport to="body">
    <div
      class="rm-delete"
      @click.self="emit('cancel')"
    >
      <div class="rm-delete__panel">
        <div class="rm-delete__header">
          <span class="rm-delete__title">{{ i18n.deleteTitle }}</span>
          <button
            class="rm-delete__close"
            :title="i18n.cancel"
            @click="emit('cancel')"
          >
            <IconWrapper
              name="close"
              :size="14"
            />
          </button>
        </div>

        <div class="rm-delete__body">
          <div class="rm-delete__summary">
            {{ i18n.deleteConfirmMessage.replace("{count}", String(items.length)).replace("{size}", sizeText) }}
          </div>

          <div
            v-if="referencedItems.length > 0"
            class="rm-delete__warning"
          >
            <div class="rm-delete__warning-title">
              {{ i18n.deleteReferencedWarning.replace("{refs}", String(totalRefs)).replace("{docs}", String(referencedItems.length)) }}
            </div>
            <ul class="rm-delete__list">
              <li
                v-for="item in referencedItems.slice(0, 6)"
                :key="item.path"
                class="rm-delete__item"
              >
                <span
                  class="rm-delete__item-path"
                  :title="item.path"
                >{{ item.path }}</span>
                <span class="rm-delete__item-ref">{{ item.refCount }}</span>
              </li>
              <li
                v-if="referencedItems.length > 6"
                class="rm-delete__more"
              >
                +{{ referencedItems.length - 6 }}
              </li>
            </ul>
          </div>

          <div class="rm-delete__hint">
            {{ i18n.deleteTrashHint }}
          </div>

          <div
            v-if="error"
            class="rm-delete__error"
          >
            {{ error }}
          </div>
        </div>

        <div class="rm-delete__footer">
          <button
            class="rm-delete__btn"
            :disabled="deleting"
            @click="emit('cancel')"
          >
            {{ i18n.cancel }}
          </button>
          <button
            class="rm-delete__btn is-danger"
            :disabled="deleting"
            @click="emit('confirm')"
          >
            {{ deleting ? i18n.loading : i18n.deleteAsset }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import type {
  AssetItem,
  ResourceManagerI18n,
} from "../types"
import { computed } from "vue"
import IconWrapper from "@/components/IconWrapper.vue"
import { formatBytes } from "@/utils/format"

interface Props {
  i18n: ResourceManagerI18n
  items: AssetItem[]
  deleting: boolean
  /** 删除失败原因（空串 = 无错误） */
  error: string
}

interface Emits {
  (e: "confirm"): void
  (e: "cancel"): void
}

const props = defineProps<Props>()
const emit = defineEmits<Emits>()

const referencedItems = computed(() => props.items.filter((item) => item.refCount > 0))
const totalRefs = computed(() => referencedItems.value.reduce((sum, item) => sum + item.refCount, 0))
const sizeText = computed(() => formatBytes(props.items.reduce((sum, item) => sum + item.size, 0), 1))
</script>

<style scoped lang="scss">
@use "../styles/DeleteAsset.scss";
</style>
