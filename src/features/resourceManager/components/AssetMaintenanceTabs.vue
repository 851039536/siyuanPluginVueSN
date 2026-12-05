<!-- 维护类页签：当前文档资源 / 丢失资源 / 未使用资源 / 重建索引 -->
<template>
  <div class="rm-maintenance">
    <!-- 当前文档资源 -->
    <template v-if="activeTab === 'docAssets'">
      <DocAssetsSection
        :i18n="i18n"
        :on-locate="onLocate"
        :on-copy-path="onCopyPath"
        :on-copy-md-ref="onCopyMdRef"
      />
    </template>

    <!-- 丢失资源 -->
    <template v-else-if="activeTab === 'missingAssets'">
      <EmptyState
        v-if="loading"
        icon="refresh"
        :text="i18n.loading"
        spin
      />
      <EmptyState
        v-else-if="missingAssets.length === 0"
        icon="linkOff"
        :text="i18n.noMissingAssets"
      />
      <ul
        v-else
        class="rm-asset-list"
      >
        <li
          v-for="path in missingAssets"
          :key="path"
          class="rm-asset-item"
        >
          <div class="rm-asset-item__info">
            <div
              class="rm-asset-item__name"
              :title="path"
            >
              {{ path }}
            </div>
          </div>
          <div class="rm-asset-item__actions">
            <button
              class="rm-btn small"
              @click="onLocate(path)"
            >
              {{ i18n.locate }}
            </button>
          </div>
        </li>
      </ul>
    </template>

    <!-- 未使用资源 -->
    <template v-else-if="activeTab === 'unusedAssets'">
      <div
        v-if="unusedAssets.length > 0 && !loading"
        class="rm-section__actions"
      >
        <button
          class="rm-btn danger small"
          @click="onDeleteAllUnused"
        >
          {{ i18n.deleteAllUnused }}
        </button>
      </div>
      <EmptyState
        v-if="loading"
        icon="refresh"
        :text="i18n.loading"
        spin
      />
      <EmptyState
        v-else-if="unusedAssets.length === 0"
        icon="delete"
        :text="i18n.noUnusedAssets"
      />
      <ul
        v-else
        class="rm-asset-list"
      >
        <li
          v-for="path in unusedAssets"
          :key="path"
          class="rm-asset-item"
        >
          <div class="rm-asset-item__info">
            <div
              class="rm-asset-item__name"
              :title="path"
            >
              {{ path }}
            </div>
          </div>
          <div class="rm-asset-item__actions">
            <button
              class="rm-btn small danger"
              @click="onDeleteUnused(path)"
            >
              {{ i18n.deleteUnused }}
            </button>
          </div>
        </li>
      </ul>
    </template>

    <!-- 重建索引 -->
    <template v-else-if="activeTab === 'rebuildIndex'">
      <div class="rm-section__title">
        {{ i18n.rebuildIndex }}
      </div>
      <button
        class="rm-btn primary"
        :disabled="rebuildingIndex"
        @click="onRebuild"
      >
        {{ rebuildingIndex ? i18n.rebuildIndexStart : i18n.rebuildIndex }}
      </button>
      <div
        v-if="rebuildResult"
        class="rm-result"
      >
        {{ rebuildResult }}
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import type { ResourceManagerI18n } from "../types"
import DocAssetsSection from "./DocAssetsSection.vue"
import EmptyState from "./EmptyState.vue"

interface Props {
  i18n: ResourceManagerI18n
  /** 当前页签 key（docAssets / missingAssets / unusedAssets / rebuildIndex） */
  activeTab: string
  loading: boolean
  missingAssets: string[]
  unusedAssets: string[]
  rebuildingIndex: boolean
  rebuildResult: string
  onLocate: (path: string) => void
  onCopyPath: (path: string) => void
  onCopyMdRef: (path: string, isImage: boolean) => void
  onDeleteUnused: (path: string) => void
  onDeleteAllUnused: () => void
  onRebuild: () => void
}

defineProps<Props>()
</script>

<style scoped lang="scss">
@use "../styles/AssetMaintenanceTabs.scss";
</style>
