<!-- 文档分析功能 - 统一设置对话框（健康度/0B排除书签/名称排除/平台管理/查询默认/发布标准） -->
<template>
  <Teleport to="body">
    <Dialog
      :visible="visible"
      :header="i18n.settings"
      size="medium"
      :close-label="i18n.settingsClose"
      dismissable-mask
      @update:visible="handleVisibleChange"
    >
      <!-- 顶部分类标签栏：配置分区切换（每屏只展示当前分区） -->
      <Tabs
        :value="activeSection"
        size="xsmall"
        class="settings-tabs"
        @update:value="(v) => activeSection = v as SectionKey"
      >
        <TabList>
          <Tab
            v-for="s in SECTIONS"
            :key="s.key"
            :value="s.key"
          >
            <Icon :icon="s.icon" />
            {{ i18n[s.labelKey] }}
          </Tab>
        </TabList>
      </Tabs>

      <div class="settings-body">
        <!-- 健康度分区：扣分项勾选 + 0B 排除书签勾选 -->
        <HealthSection
          v-show="activeSection === 'health'"
          v-model:enabledDeductions="draft.enabledDeductions"
          v-model:zeroByteExcludeBookmarks="draft.zeroByteExcludeBookmarks"
          :bookmark-distribution="bookmarkDistribution"
          :i18n="i18n"
        />

        <!-- 名称排除分区：重名文档名称排除 -->
        <ExcludeSection
          v-show="activeSection === 'exclude'"
          :visible="visible"
          v-model:names="draft.duplicateNames"
          :i18n="i18n"
        />

        <!-- 平台管理分区：平台增删/排序/判定/隐藏 -->
        <PlatformSection
          v-show="activeSection === 'platform'"
          :visible="visible"
          v-model:platforms="draft.platforms"
          v-model:valid="platformValid"
          :i18n="i18n"
        />

        <!-- 查询默认分区：隐藏零值 + 默认笔记本 + 默认排序 -->
        <QuerySection
          v-show="activeSection === 'query'"
          v-model:hideZero="draft.hideZero"
          v-model:notebookId="draft.notebookId"
          v-model:sortField="draft.sortField"
          v-model:sortOrder="draft.sortOrder"
          :notebooks="notebooks"
          :i18n="i18n"
        />

        <!-- 发布标准分区：书签语义说明（原面板底部常驻提示迁入） -->
        <PublishStandardSection
          v-show="activeSection === 'standard'"
          :i18n="i18n"
        />
      </div>

      <!-- 底部操作栏 -->
      <template #footer>
        <Button
          variant="ghost"
          size="xsmall"
          dense
          :disabled="saving"
          @click="handleCancel"
        >
          {{ i18n.cancel }}
        </Button>
        <Button
          variant="primary"
          size="xsmall"
          dense
          :disabled="!platformValid"
          :loading="saving"
          @click="handleSave"
        >
          {{ i18n.save }}
        </Button>
      </template>
    </Dialog>
  </Teleport>
</template>

<script setup lang="ts">
import { Icon } from "@iconify/vue"
import { computed, reactive, ref, watch } from "vue"
import Button from "@/components/Button.vue"
import Dialog from "@/components/Dialog.vue"
import Tab from "@/components/Tab.vue"
import TabList from "@/components/TabList.vue"
import Tabs from "@/components/Tabs.vue"
import type {
  DocI18n,
  DocI18nKey,
  DocStats,
  FilterOptions,
  HealthSettings,
  NotebookInfo,
  PlatformMeta,
  SettingsDraft,
  ViewSettings,
} from "../../types/index"
import ExcludeSection from "./ExcludeSection.vue"
import HealthSection from "./HealthSection.vue"
import PlatformSection from "./PlatformSection.vue"
import PublishStandardSection from "./PublishStandardSection.vue"
import QuerySection from "./QuerySection.vue"

interface Props {
  visible: boolean
  healthSettings: HealthSettings
  duplicateNameFilter: string[]
  viewSettings: ViewSettings
  platforms: PlatformMeta[]
  filterOptions: FilterOptions
  notebooks: NotebookInfo[]
  /** 文档统计（书签分布供 0B 排除书签选项） */
  stats: DocStats
  /** 父级正在持久化设置（保存期间禁止重复提交与关闭） */
  saving: boolean
  /** docAnalysis 分片 i18n（标题/分区/操作文案） */
  i18n: DocI18n
}

const props = defineProps<Props>()

const emit = defineEmits<{
  (e: "close"): void
  (e: "saved", draft: SettingsDraft): void
}>()

/** 平台分区校验是否通过（保存按钮禁用条件） */
const platformValid = ref(true)

/** 配置分区 key */
type SectionKey = "health" | "exclude" | "platform" | "query" | "standard"

/** 顶部分类标签页元数据（图标 + i18n 键；新增分区在此追加一项即可） */
const SECTIONS: { key: SectionKey, labelKey: DocI18nKey, icon: string }[] = [
  { key: "health", labelKey: "secHealth", icon: "mdi:heart-pulse" },
  { key: "exclude", labelKey: "secExclude", icon: "mdi:filter-remove-outline" },
  { key: "platform", labelKey: "secPlatform", icon: "mdi:cloud-check-outline" },
  { key: "query", labelKey: "secQuery", icon: "mdi:tune-variant" },
  { key: "standard", labelKey: "secStandard", icon: "mdi:bookmark-check-outline" },
]

/** 当前激活的配置分区 */
const activeSection = ref<SectionKey>("health")

/** 聚合副本：打开时从各持久化状态初始化，编辑过程仅改副本 */
const draft = reactive<SettingsDraft>({
  enabledDeductions: [],
  zeroByteExcludeBookmarks: [],
  duplicateNames: [],
  hideZero: false,
  platforms: [],
  notebookId: "",
  sortField: "wordCount",
  sortOrder: "asc",
})

/** 打开/首次挂载时用各持久化状态初始化副本（immediate 保证 v-if 首次挂载 visible=true 也能初始化） */
watch(() => props.visible, (v) => {
  if (!v) return
  activeSection.value = "health"
  draft.enabledDeductions = [...props.healthSettings.enabledDeductions]
  draft.zeroByteExcludeBookmarks = [...props.healthSettings.zeroByteExcludeBookmarks]
  draft.duplicateNames = [...props.duplicateNameFilter]
  draft.hideZero = props.viewSettings.hideZero
  draft.platforms = props.platforms.map((p) => ({ ...p, matchers: [...p.matchers] }))
  draft.notebookId = props.filterOptions.notebookId
  draft.sortField = props.filterOptions.sortField
  draft.sortOrder = props.filterOptions.sortOrder
  platformValid.value = true
}, { immediate: true })

/** 书签分布（0B 排除书签选项数据源） */
const bookmarkDistribution = computed(() => props.stats.bookmarkDistribution)

/** Dialog 关闭请求（右上角 × / Esc / 遮罩）统一上报 close */
function handleVisibleChange(value: boolean) {
  if (!value) {
    if (props.saving) return
    emit("close")
  }
}

/** 统一保存：回写副本并 emit，由父级写入各持久化槽位 */
function handleSave() {
  if (!platformValid.value || props.saving) return
  emit("saved", {
    enabledDeductions: [...draft.enabledDeductions],
    zeroByteExcludeBookmarks: [...draft.zeroByteExcludeBookmarks],
    duplicateNames: [...draft.duplicateNames],
    hideZero: draft.hideZero,
    platforms: draft.platforms.map((p) => ({
      ...p,
      id: p.id.trim(),
      name: p.name.trim(),
      matchers: p.matchers.filter(Boolean),
    })),
    notebookId: draft.notebookId,
    sortField: draft.sortField,
    sortOrder: draft.sortOrder,
  })
}

/** 取消：丢弃副本直接关闭 */
function handleCancel() {
  emit("close")
}
</script>

<style lang="scss" scoped>
@use "../../styles/SettingsPanel.scss";
</style>
