<!-- 活动详情：版本来源、缺失状态与只读 Markdown 差异；正文来自已保存版本 -->
<script setup lang="ts">
import type {
  ActivityChangeDetail,
  ActivityTextVersion,
  ActivityVersionMissingReason,
} from "../types"
import type { ActivityRow } from "../composables/useDocActivity"
import type { StatusBarI18n } from "../composables/useStatusBar"
import { computed } from "vue"
import Button from "@/components/Button.vue"
import DiffViewer from "@/components/DiffViewer.vue"
import Loader from "@/components/Loader.vue"
import Message from "@/components/Message.vue"
import Tag from "@/components/Tag.vue"
import { formatActivityTime } from "../utils/activity"

const props = defineProps<{
  i18n: StatusBarI18n
  row: ActivityRow
  detail?: ActivityChangeDetail
  before?: ActivityTextVersion
  after?: ActivityTextVersion
  /** 历史归档只读，不能再触发只针对当天记录的正文重抓 */
  retryable?: boolean
}>()

const emit = defineEmits<{
  back: []
  retry: [detailId: string]
}>()

const beforeText = computed(() => {
  if (props.before && props.detail?.before.kind === "version") return props.before.text
  if (props.detail?.before.kind === "empty") return ""
  return undefined
})
const afterText = computed(() => {
  if (props.after && props.detail?.after.kind === "version") return props.after.text
  if (props.detail?.after.kind === "empty") return ""
  return undefined
})
const canDiff = computed(() => beforeText.value !== undefined && afterText.value !== undefined)
const hasVersion = computed(() => Boolean(props.before || props.after))
const truncated = computed(() => [props.before, props.after].some(version => version && !version.complete))
const isPending = computed(() => props.detail?.state === "pending")
const canRetry = computed(() =>
  props.retryable !== false
  && props.detail
  && (props.detail.state === "partial" || props.detail.state === "unavailable"),
)

function reasonText(reason: ActivityVersionMissingReason | undefined): string {
  switch (reason) {
    case "fetch-failed":
      return props.i18n.activityDetailFetchFailed || ""
    case "history-unavailable":
    case "before-unavailable":
    case "unsupported":
      return props.i18n.activityDetailHistoryUnavailable || ""
    case "after-unavailable":
      return props.i18n.activityDetailFetchFailed || ""
    case "expired":
      return props.i18n.activityDetailExpired || ""
    case "pending":
      return props.i18n.activityDetailPreparing || ""
    default:
      return props.i18n.activityDetailNotCaptured || ""
  }
}

function sideLabel(version: ActivityTextVersion | undefined): string {
  if (!version) return ""
  const source = version.source === "history"
    ? props.i18n.activityDetailSourceHistory
    : props.i18n.activityDetailSourceObserved
  return `${source || ""} · ${formatActivityTime(version.capturedAt)}`
}

function missingLabel(side: "before" | "after"): string {
  const detail = props.detail
  if (!detail) return props.i18n.activityDetailNotCaptured || ""
  const state = detail[side]
  const head = side === "before"
    ? props.i18n.activityDetailMissingBefore
    : props.i18n.activityDetailMissingAfter
  return `${head || ""}${state.kind === "missing" ? ` · ${reasonText(state.reason)}` : ""}`
}
</script>

<template>
  <article class="activity-detail">
    <div class="activity-detail__nav">
      <Button
        variant="ghost"
        size="xsmall"
        icon="chevronLeft"
        icon-position="left"
        @click="emit('back')"
      >
        {{ i18n.activityDetailBack }}
      </Button>
    </div>

    <header class="activity-detail__header">
      <h3 class="activity-detail__title">
        {{ row.description }}
      </h3>
      <div class="activity-detail__meta">
        <Tag
          size="xsmall"
          :variant="row.tagVariant"
        >
          {{ row.label }}
        </Tag>
        <span>{{ row.time }}</span>
      </div>
      <div
        v-if="row.hpath"
        class="activity-detail__path"
        :title="row.hpath"
      >
        {{ row.hpath }}
      </div>
    </header>

    <div
      v-if="isPending"
      class="activity-detail__loading"
    >
      <Loader />
      <span>{{ i18n.activityDetailPreparing }}</span>
    </div>

    <template v-else-if="detail">
      <section
        v-if="detail.action === 'renamed' || detail.action === 'moved'"
        class="activity-detail__metadata"
      >
        <div class="activity-detail__meta-title">
          {{ i18n.activityDetailMetadata }}
        </div>
        <div class="activity-detail__meta-pair">
          <span class="activity-detail__meta-label">{{ i18n.activityDetailBefore }}</span>
          <span class="activity-detail__meta-value">{{ row.fromText || "?" }}</span>
        </div>
        <div class="activity-detail__meta-pair">
          <span class="activity-detail__meta-label">{{ i18n.activityDetailAfter }}</span>
          <span class="activity-detail__meta-value">{{ row.toText || "?" }}</span>
        </div>
      </section>

      <Message
        v-if="detail.state === 'expired'"
        severity="warn"
      >
        {{ i18n.activityDetailExpired }}
      </Message>
      <template v-else>
        <Message
          v-if="detail.before.kind === 'missing' && detail.action !== 'created'"
          severity="warn"
        >
          {{ missingLabel("before") }}
        </Message>
        <Message
          v-if="detail.after.kind === 'missing' && detail.action !== 'deleted'"
          severity="warn"
        >
          {{ missingLabel("after") }}
        </Message>
        <Message
          v-if="truncated"
          severity="warn"
        >
          {{ i18n.activityDetailTruncated }}
        </Message>

        <section
          v-if="canDiff"
          class="activity-detail__diff"
        >
          <div class="activity-detail__version-heads">
            <div>
              <span class="activity-detail__meta-label">{{ i18n.activityDetailBefore }}</span>
              <span
                v-if="before"
                class="activity-detail__version-source"
              >{{ sideLabel(before) }}</span>
              <span
                v-else
                class="activity-detail__version-source"
              >{{ i18n.activityDetailEmptyDocument }}</span>
            </div>
            <div>
              <span class="activity-detail__meta-label">{{ i18n.activityDetailAfter }}</span>
              <span
                v-if="after"
                class="activity-detail__version-source"
              >{{ sideLabel(after) }}</span>
              <span
                v-else
                class="activity-detail__version-source"
              >{{ i18n.activityDetailEmptyDocument }}</span>
            </div>
          </div>
          <DiffViewer
            :before-text="beforeText ?? ''"
            :after-text="afterText ?? ''"
            :title="i18n.activityDetailDiffTitle"
            :unified-label="i18n.activityDetailUnified"
            :split-label="i18n.activityDetailSplit"
            :unified-title="i18n.activityDetailUnifiedTitle"
            :split-title="i18n.activityDetailSplitTitle"
          />
        </section>

        <section
          v-else-if="hasVersion"
          class="activity-detail__single"
        >
          <template v-if="beforeText !== undefined">
            <div class="activity-detail__meta-title">
              {{ i18n.activityDetailBefore }}
            </div>
            <pre class="activity-detail__preview">{{ beforeText || i18n.activityDetailEmptyDocument }}</pre>
          </template>
          <template v-if="afterText !== undefined">
            <div class="activity-detail__meta-title">
              {{ i18n.activityDetailAfter }}
            </div>
            <pre class="activity-detail__preview">{{ afterText || i18n.activityDetailEmptyDocument }}</pre>
          </template>
        </section>

        <div
          v-if="canRetry"
          class="activity-detail__actions"
        >
          <Button
            size="small"
            @click="emit('retry', detail.detailId)"
          >
            {{ i18n.activityDetailRetry }}
          </Button>
        </div>
      </template>
    </template>

    <Message
      v-else
      severity="info"
    >
      {{ i18n.activityDetailNotCaptured }}
    </Message>
  </article>
</template>

<style scoped lang="scss">
@use "../styles/activityDetail.scss";
</style>
