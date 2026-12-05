<!-- 删除历史弹窗：批次列表、释放空间统计、复制待恢复清单 -->
<template>
  <Teleport to="body">
    <div
      class="rm-history"
      @click.self="onClose"
    >
      <div class="rm-history__panel">
        <div class="rm-history__header">
          <span class="rm-history__title">{{ i18n.deletionHistoryTitle }}</span>
          <button
            class="rm-history__close"
            :title="i18n.cancel"
            @click="onClose"
          >
            <IconWrapper
              name="close"
              :size="14"
            />
          </button>
        </div>

        <div class="rm-history__body">
          <div
            v-if="batches.length === 0"
            class="rm-history__empty"
          >
            {{ i18n.deletionHistoryEmpty }}
          </div>
          <div
            v-for="batch in batches"
            :key="batch.id"
            class="rm-history__batch"
          >
            <div class="rm-history__batch-head">
              <span class="rm-history__time">{{ formatTime(batch.at) }}</span>
              <span class="rm-history__meta">
                {{ batch.items.length }} · {{ formatBytes(batch.freedBytes, 1) }}
              </span>
            </div>
            <ul class="rm-history__list">
              <li
                v-for="item in batch.items.slice(0, 5)"
                :key="item.path"
                class="rm-history__item"
              >
                <span
                  class="rm-history__path"
                  :title="item.path"
                >{{ item.path }}</span>
                <span class="rm-history__size">{{ formatBytes(item.size, 1) }}</span>
              </li>
              <li
                v-if="batch.items.length > 5"
                class="rm-history__more"
              >
                +{{ batch.items.length - 5 }}
              </li>
            </ul>
            <button
              class="rm-history__copy"
              @click="onCopy(batch)"
            >
              {{ i18n.copyRestoreList }}
            </button>
          </div>
        </div>

        <div class="rm-history__footer">
          <button
            class="rm-history__btn"
            :disabled="batches.length === 0"
            @click="onClear"
          >
            {{ i18n.clearHistory }}
          </button>
          <button
            class="rm-history__btn"
            @click="onClose"
          >
            {{ i18n.cancel }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import type {
  DeletionBatch,
  ResourceManagerI18n,
} from "../types"
import IconWrapper from "@/components/IconWrapper.vue"
import {
  formatBytes,
  formatTime,
} from "@/utils/format"

interface Props {
  i18n: ResourceManagerI18n
  batches: DeletionBatch[]
  onClose: () => void
  onCopy: (batch: DeletionBatch) => void
  onClear: () => void
}

defineProps<Props>()
</script>

<style scoped lang="scss">
@use "../styles/DeletionHistory.scss";
</style>
