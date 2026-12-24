<!-- 操作日志 Dock 面板：实时读取共享服务，筛选 / 分页 / 展开审查 / 确认清空 -->
<template>
  <div class="operation-log">
    <!-- 头部：标题、实时计数、刷新与清空 -->
    <header class="ol-header">
      <div class="ol-header__title">
        <IconWrapper
          name="operationLog"
          :size="15"
          aria-hidden="true"
        />
        <h2 class="ol-header__heading">
          {{ t.title }}
        </h2>
      </div>
      <div class="ol-header__actions">
        <span
          class="ol-header__summary"
          role="status"
          aria-live="polite"
        >{{ summaryText }}</span>
        <Button
          variant="ghost"
          size="xsmall"
          icon="refresh"
          :title="t.refresh"
          :aria-label="t.refresh"
          :loading="loading"
          :disabled="serviceMissing"
          @click="refresh()"
        />
        <Button
          variant="ghost"
          severity="danger"
          size="xsmall"
          icon="delete"
          :disabled="!canClear"
          @click="openClear"
        >
          {{ t.clear.button }}
        </Button>
      </div>
    </header>

    <!-- 服务未初始化：明确不可用，并提供重新解析单例的重试入口 -->
    <div
      v-if="serviceMissing"
      class="ol-unavailable"
      role="alert"
    >
      <IconWrapper
        name="alertCircle"
        :size="26"
        class="ol-unavailable__icon"
        aria-hidden="true"
      />
      <p class="ol-unavailable__title">
        {{ t.title }}
      </p>
      <p class="ol-unavailable__text">
        {{ t.serviceUnavailable }}
      </p>
      <Button
        variant="primary"
        outlined
        size="small"
        icon="refresh"
        @click="retryConnect"
      >
        {{ t.retry }}
      </Button>
    </div>

    <template v-else>
      <!-- 筛选区：时间范围 / 模块（含计数）/ 结果 / 触发方式 / 关键词 -->
      <section class="ol-filters">
        <div class="ol-filters__grid">
          <Select
            :model-value="timeRange"
            :options="timeRangeOptions"
            :label="t.filters.time"
            size="small"
            @update:model-value="setTimeRange"
          />
          <Select
            :model-value="moduleFilter"
            :options="moduleOptions"
            :label="t.filters.module"
            size="small"
            filterable
            :filter-placeholder="t.filters.moduleFilterPlaceholder"
            :empty-text="t.filters.moduleEmpty"
            @update:model-value="setModuleFilter"
          />
          <Select
            :model-value="outcomeFilter"
            :options="outcomeOptions"
            :label="t.filters.outcome"
            size="small"
            @update:model-value="setOutcomeFilter"
          />
          <Select
            :model-value="triggerFilter"
            :options="triggerOptions"
            :label="t.filters.trigger"
            size="small"
            @update:model-value="setTriggerFilter"
          />
        </div>
        <Input
          :model-value="keywordInput"
          :label="t.filters.keyword"
          :placeholder="t.filters.keywordPlaceholder"
          prefix-icon="search"
          size="small"
          clearable
          @update:model-value="onKeywordInput"
        />
      </section>

      <!-- 状态提示：清空结果 / 读取错误 / 存储健康（不可用、未保存、损坏行、丢弃） -->
      <div
        v-if="notice || loadError || storageMessage || disabledMessage || unsavedMessage || corruptMessage || droppedMessage"
        class="ol-notices"
      >
        <Message
          v-if="notice"
          :severity="notice.severity"
          :icon="notice.severity === 'success' ? 'checkCircle' : 'alertCircle'"
          closable
          :close-label="t.closeNotice"
          @close="dismissNotice"
        >
          {{ notice.text }}
        </Message>
        <Message
          v-if="loadError"
          severity="error"
          icon="alertCircle"
          closable
          :close-label="t.closeNotice"
          @close="dismissLoadError"
        >
          {{ loadError }}
        </Message>
        <Message
          v-if="storageMessage"
          severity="error"
          icon="alertCircle"
        >
          {{ storageMessage }}
        </Message>
        <Message
          v-if="disabledMessage"
          severity="warn"
          icon="warning"
        >
          {{ disabledMessage }}
        </Message>
        <Message
          v-if="unsavedMessage"
          severity="warn"
          icon="warning"
        >
          {{ unsavedMessage }}
        </Message>
        <Message
          v-if="corruptMessage"
          severity="warn"
          icon="warning"
        >
          {{ corruptMessage }}
        </Message>
        <Message
          v-if="droppedMessage"
          severity="warn"
          icon="warning"
        >
          {{ droppedMessage }}
        </Message>
      </div>

      <!-- 列表区（独立滚动）：加载 / 无记录 / 无匹配 / 记录列表 -->
      <div class="ol-scroll">
        <div
          v-if="entries.length === 0 && loading"
          class="ol-empty"
          role="status"
          aria-live="polite"
        >
          <IconWrapper
            name="clockOutline"
            :size="24"
            class="ol-empty__icon"
            aria-hidden="true"
          />
          <p class="ol-empty__title">
            {{ t.loading }}
          </p>
        </div>

        <div
          v-else-if="entries.length === 0"
          class="ol-empty"
        >
          <IconWrapper
            name="clockOutline"
            :size="24"
            class="ol-empty__icon"
            aria-hidden="true"
          />
          <p class="ol-empty__title">
            {{ t.empty.noRecordsTitle }}
          </p>
          <p class="ol-empty__desc">
            {{ t.empty.noRecordsDesc }}
          </p>
        </div>

        <div
          v-else-if="total === 0"
          class="ol-empty"
        >
          <IconWrapper
            name="search"
            :size="24"
            class="ol-empty__icon"
            aria-hidden="true"
          />
          <p class="ol-empty__title">
            {{ t.empty.noMatchTitle }}
          </p>
          <p class="ol-empty__desc">
            {{ t.empty.noMatchDesc }}
          </p>
          <Button
            variant="primary"
            outlined
            size="xsmall"
            @click="resetFilters"
          >
            {{ t.filters.reset }}
          </Button>
        </div>

        <ul
          v-else
          class="ol-list"
          :aria-label="t.listLabel"
        >
          <OperationLogItem
            v-for="entry in pagedEntries"
            :key="entry.id"
            :entry="entry"
            :module-label="moduleLabel(entry.module)"
            :t="t"
            :expanded="isExpanded(entry.id)"
            @toggle="toggleEntry(entry.id)"
          />
        </ul>
      </div>

      <!-- 分页：20 / 50 / 100；页码越界由状态层与 Paginator 双重收敛 -->
      <footer
        v-if="total > 0"
        class="ol-footer"
      >
        <Paginator
          v-model:page="page"
          v-model:rows="rows"
          :total="total"
          :rows-per-page-options="rowsPerPageOptions"
          :labels="paginationLabels"
          :report-template="reportTemplate"
          :show-first-last="false"
          :show-jump-input="false"
          :page-link-size="3"
          size="xsmall"
        />
      </footer>
    </template>

    <!-- 清空确认：只有用户确认后才调用服务；成功/失败以实际结果为准 -->
    <Teleport to="body">
      <ConfirmDialog
        v-model:visible="clearVisible"
        :header="t.clear.title"
        :message="clearMessage"
        :accept-label="t.clear.confirm"
        :reject-label="t.clear.cancel"
        accept-severity="danger"
        :accept-loading="clearing"
        :close-label="t.closeNotice"
        @confirm="confirmClear"
        @cancel="cancelClear"
      />
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import type { OperationLogI18n } from "./types"
import { computed } from "vue"
import Button from "@/components/Button.vue"
import ConfirmDialog from "@/components/ConfirmDialog.vue"
import IconWrapper from "@/components/IconWrapper.vue"
import Input from "@/components/Input.vue"
import Message from "@/components/Message.vue"
import Paginator from "@/components/Paginator.vue"
import Select from "@/components/Select.vue"
import { useOperationLogPage } from "./composables/useOperationLogPage"
import OperationLogItem from "./components/OperationLogItem.vue"

interface Props {
  /**
   * 页面文案。推荐传 `plugin.i18n.operationLog` 分片；
   * 也兼容直接传插件全根 i18n（内部会取 `operationLog` 分片）。
   */
  i18n?: Record<string, any>
}

const props = withDefaults(defineProps<Props>(), {
  i18n: () => ({}),
})

function isShard(value: unknown): value is Record<string, any> {
  return !!value && typeof value === "object" && !Array.isArray(value)
}

/** 全根 i18n（仅当传入的是全根对象时可用），用于 titleI18nKey 兜底。 */
const rootI18n = computed<Record<string, unknown>>(() => {
  const raw = props.i18n || {}
  return isShard((raw as Record<string, unknown>).operationLog) ? (raw as Record<string, unknown>) : {}
})

const t = computed<OperationLogI18n>(() => {
  const raw = props.i18n || {}
  const shard = (raw as Record<string, unknown>).operationLog
  return (isShard(shard) ? shard : raw) as OperationLogI18n
})

const {
  serviceMissing,
  entries,
  loading,
  loadError,
  notice,
  retryConnect,
  refresh,
  dismissNotice,
  dismissLoadError,
  timeRange,
  moduleFilter,
  outcomeFilter,
  triggerFilter,
  keywordInput,
  timeRangeOptions,
  moduleOptions,
  outcomeOptions,
  triggerOptions,
  setTimeRange,
  setModuleFilter,
  setOutcomeFilter,
  setTriggerFilter,
  onKeywordInput,
  resetFilters,
  page,
  rows,
  total,
  pagedEntries,
  rowsPerPageOptions,
  paginationLabels,
  reportTemplate,
  summaryText,
  moduleLabel,
  isExpanded,
  toggleEntry,
  storageMessage,
  disabledMessage,
  unsavedMessage,
  corruptMessage,
  droppedMessage,
  clearVisible,
  clearing,
  canClear,
  clearMessage,
  openClear,
  cancelClear,
  confirmClear,
} = useOperationLogPage({ t, rootI18n })
</script>

<style lang="scss" scoped>
@use "./styles/index.scss";
</style>
