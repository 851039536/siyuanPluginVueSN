<!--
  状态栏「今日活动」：今日统计 chip + 详情抽屉（今日统计 + 最近动态）+ 底部居中 Toast。

  抽屉与 Toast Teleport 到 body，避免继承状态栏的层叠上下文与显隐；
  文档动态由状态栏主入口的 useDocActivity 常驻采集（与 chip 显隐解耦），
  本组件只负责展示与关闭 Toast；结构变更聚合为一条 Toast。
-->
<script setup lang="ts">
import type { ToastMessageOptionsPublic } from "@/components/Toast.vue"
import type { StatusBarActivityVersionStore } from "../types"
import type { StatusBarI18n } from "../composables/useStatusBar"
import type { ActivityHistoryDay, ActivityRow } from "../composables/useDocActivity"
import { computed, nextTick, ref, watch } from "vue"
import Button from "@/components/Button.vue"
import ConfirmDialog from "@/components/ConfirmDialog.vue"
import Drawer from "@/components/Drawer.vue"
import IconWrapper from "@/components/IconWrapper.vue"
import Message from "@/components/Message.vue"
import Paginator from "@/components/Paginator.vue"
import Select from "@/components/Select.vue"
import Tag from "@/components/Tag.vue"
import Toast from "@/components/Toast.vue"
import { ACTIVITY_PAGE_SIZE } from "../types"
import {
  emptyActivityVersionStore,
  findActivityDetail,
  findActivityVersion,
} from "../utils/activityVersions"
import ActivityDetail from "./ActivityDetail.vue"
import MonitorItem from "./MonitorItem.vue"

const props = defineProps<{
  i18n: StatusBarI18n
  /** 今日新增/修改展示值（与状态栏其它监控项同源） */
  todayDisplay: string
  /** 今日统计 tooltip，同时作为抽屉上半部分摘要 */
  todayTooltip: string
  /** 当天文档动态事件日志（由 statusBar 主入口常驻采集） */
  activityRows: ActivityRow[]
  /** 已归档的历史日期（最新在前），每项含当日行与该日期的正文版本 */
  historyDays: ActivityHistoryDay[]
  /** 结构变更 Toast 消息 */
  toastMessages: ToastMessageOptionsPublic[]
  /** 最近一次快照/探针查询是否失败 */
  queryFailed: boolean
  /** 当天已保存的正文版本与详情引用 */
  versionStore: StatusBarActivityVersionStore
}>()

const emit = defineEmits<{
  toastUpdate: [messages: ToastMessageOptionsPublic[]]
  retryDetail: [detailId: string]
  deleteDay: [day: string | null]
}>()

const { i18n } = props

const TODAY_DAY = "__today__"
const drawerVisible = ref(false)
const selectedDetailId = ref<string | null>(null)
const selectedDay = ref(TODAY_DAY)
const activityPage = ref(1)
const deleteConfirmVisible = ref(false)
const activityList = ref<HTMLElement | null>(null)
let lastOpenedDetailId: string | null = null
const isTodaySelected = computed(() => selectedDay.value === TODAY_DAY)
const selectedHistoryDay = computed(() =>
  isTodaySelected.value
    ? undefined
    : props.historyDays.find(item => item.day === selectedDay.value),
)
const displayedRows = computed<ActivityRow[]>(() =>
  isTodaySelected.value ? props.activityRows : selectedHistoryDay.value?.rows ?? [],
)
const displayedVersionStore = computed<StatusBarActivityVersionStore>(() =>
  isTodaySelected.value
    ? props.versionStore
    : selectedHistoryDay.value?.versionStore ?? emptyActivityVersionStore(selectedDay.value),
)
const activityDayOptions = computed(() => [
  { value: TODAY_DAY, label: props.i18n.activityToday || "" },
  ...props.historyDays.map(item => ({ value: item.day, label: item.day })),
])
const deleteConfirmMessage = computed(() => {
  const label = isTodaySelected.value ? props.i18n.activityToday || "" : selectedDay.value
  return (props.i18n.activityDeleteDayConfirm || "").replace("{day}", label)
})
const selectedRow = computed(() =>
  selectedDetailId.value
    ? displayedRows.value.find(row => row.detailId === selectedDetailId.value)
    : undefined,
)
const selectedDetail = computed(() =>
  selectedDetailId.value
    ? findActivityDetail(displayedVersionStore.value, selectedDetailId.value)
    : undefined,
)
const selectedBefore = computed(() =>
  selectedDetail.value?.before.kind === "version"
    ? findActivityVersion(displayedVersionStore.value, selectedDetail.value.before.versionId)
    : undefined,
)
const selectedAfter = computed(() =>
  selectedDetail.value?.after.kind === "version"
    ? findActivityVersion(displayedVersionStore.value, selectedDetail.value.after.versionId)
    : undefined,
)
const activityPageRows = computed(() => {
  const start = (activityPage.value - 1) * ACTIVITY_PAGE_SIZE
  return displayedRows.value.slice(start, start + ACTIVITY_PAGE_SIZE)
})
const activityPaginationLabels = computed(() => ({
  first: props.i18n.activityPageFirst || "",
  prev: props.i18n.activityPagePrev || "",
  next: props.i18n.activityPageNext || "",
  last: props.i18n.activityPageLast || "",
}))

watch(drawerVisible, (visible) => {
  if (!visible) {
    selectedDetailId.value = null
    selectedDay.value = TODAY_DAY
    activityPage.value = 1
    deleteConfirmVisible.value = false
    lastOpenedDetailId = null
  }
})

watch(selectedDay, () => {
  selectedDetailId.value = null
  activityPage.value = 1
  lastOpenedDetailId = null
})

watch(() => props.historyDays, (days) => {
  if (!isTodaySelected.value && !days.some(item => item.day === selectedDay.value)) {
    selectedDay.value = TODAY_DAY
  }
})

watch(displayedRows, (rows) => {
  if (selectedDetailId.value && !rows.some(row => row.detailId === selectedDetailId.value)) {
    selectedDetailId.value = null
  }
})

function openDetail(detailId: string): void {
  lastOpenedDetailId = detailId
  selectedDetailId.value = detailId
}

async function backToList(): Promise<void> {
  const target = lastOpenedDetailId
  selectedDetailId.value = null
  if (target) {
    const index = displayedRows.value.findIndex(row => row.detailId === target)
    if (index >= 0) activityPage.value = Math.floor(index / ACTIVITY_PAGE_SIZE) + 1
  }
  await nextTick()
  if (!target || !activityList.value) return
  const buttons = Array.from(activityList.value.querySelectorAll<HTMLButtonElement>("[data-detail-id]"))
  buttons.find(button => button.dataset.detailId === target)?.focus()
}

function requestDeleteDay(): void {
  if (!displayedRows.value.length) return
  deleteConfirmVisible.value = true
}

function confirmDeleteDay(): void {
  const target = isTodaySelected.value ? null : selectedDay.value
  deleteConfirmVisible.value = false
  activityPage.value = 1
  lastOpenedDetailId = null
  emit("deleteDay", target)
  if (target) selectedDay.value = TODAY_DAY
}
</script>

<template>
  <MonitorItem
    item-class="action-item today-activity-item"
    :title="todayTooltip"
    @click="drawerVisible = true"
  >
    {{ todayDisplay }}
  </MonitorItem>

  <Teleport to="body">
    <Drawer
      v-model:visible="drawerVisible"
      :header="selectedRow ? i18n.activityDetailTitle : i18n.monitorToday"
      :aria-label="selectedRow ? i18n.activityDetailTitle : i18n.monitorToday"
      :closable="false"
      position="right"
      :size="selectedRow ? 'large' : 'medium'"
      dismissable-mask
    >
      <div class="activity-drawer">
        <ActivityDetail
          v-if="selectedRow"
          :i18n="i18n"
          :row="selectedRow"
          :detail="selectedDetail"
          :before="selectedBefore"
          :after="selectedAfter"
          :retryable="isTodaySelected"
          @back="backToList"
          @retry="emit('retryDetail', $event)"
        />
        <template v-else>
          <section
            v-if="isTodaySelected"
            class="activity-summary"
          >
            <div class="activity-section-title">
              {{ i18n.activitySectionToday }}
            </div>
            <p class="activity-summary-text">
              {{ todayTooltip }}
            </p>
          </section>

          <section class="activity-recent">
            <div class="activity-section-head">
              <div class="activity-section-title">
                {{ isTodaySelected ? i18n.activitySectionRecent : i18n.activitySectionHistory }}
              </div>
              <div class="activity-history-tools">
                <Select
                  v-model="selectedDay"
                  class="activity-day-select"
                  size="xsmall"
                  :options="activityDayOptions"
                  :aria-label="i18n.activityHistoryDay || ''"
                />
                <Button
                  v-if="displayedRows.length > 0"
                  variant="ghost"
                  size="xsmall"
                  icon="deleteOutline"
                  :title="i18n.activityDeleteDay || ''"
                  :aria-label="i18n.activityDeleteDay || ''"
                  @click="requestDeleteDay"
                />
              </div>
            </div>
            <Message
              v-if="queryFailed && isTodaySelected"
              class="activity-query-error"
              severity="warn"
            >
              {{ i18n.activityQueryFailed }}
            </Message>
            <div
              v-if="displayedRows.length === 0"
              class="activity-empty"
            >
              {{ i18n.activityEmpty }}
            </div>
            <ul
              v-else
              ref="activityList"
              class="activity-list"
            >
              <li
                v-for="row in activityPageRows"
                :key="row.key"
                class="activity-row"
              >
                <button
                  type="button"
                  class="activity-row__button"
                  :data-detail-id="row.detailId"
                  :aria-label="`${row.label} ${row.description} ${row.time}`"
                  @click="openDetail(row.detailId)"
                >
                  <span class="activity-row__time">{{ row.time }}</span>
                  <Tag
                    size="xsmall"
                    :variant="row.tagVariant"
                  >
                    {{ row.label }}
                  </Tag>
                  <span class="activity-row__text">
                    <span
                      class="activity-row__desc"
                      :title="row.description"
                    >{{ row.description }}</span>
                    <span
                      v-if="row.hpath"
                      class="activity-row__path"
                      :title="row.hpath"
                    >{{ row.hpath }}</span>
                  </span>
                  <IconWrapper
                    class="activity-row__chevron"
                    name="chevronRight"
                    size="small"
                  />
                </button>
              </li>
            </ul>
            <Paginator
              v-model:page="activityPage"
              class="activity-pagination"
              :rows="ACTIVITY_PAGE_SIZE"
              :total="displayedRows.length"
              :show-page-links="false"
              :always-show="false"
              :labels="activityPaginationLabels"
              size="xsmall"
            />
          </section>
        </template>
      </div>

      <template #footer>
        <Button
          size="small"
          @click="drawerVisible = false"
        >
          {{ i18n.activityClose }}
        </Button>
      </template>
    </Drawer>

    <ConfirmDialog
      v-model:visible="deleteConfirmVisible"
      :header="i18n.activityDeleteDay || ''"
      :message="deleteConfirmMessage"
      :accept-label="i18n.activityDeleteDayAccept || ''"
      :reject-label="i18n.activityDeleteDayCancel || ''"
      @confirm="confirmDeleteDay"
    />

    <Toast
      class="activity-toast"
      :messages="toastMessages"
      position="bottom-center"
      size="small"
      :close-label="i18n.activityClose"
      :aria-label="i18n.monitorToday"
      @update:messages="emit('toastUpdate', $event)"
    />
  </Teleport>
</template>

<style scoped lang="scss">
@use "../styles/activity.scss";
</style>
