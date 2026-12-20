<!-- 功能抽屉面板：网格/列表展示所有功能入口，支持搜索、自定义分类 Tab、分类管理 -->
<template>
  <Teleport to="body">
    <div
      v-if="visible"
      class="feature-drawer-overlay"
      @click="emit('close')"
    />
    <Transition name="drawer-slide">
      <div
        v-if="visible"
        class="feature-drawer"
      >
        <div class="feature-drawer-header">
          <!-- 抽屉标题："功能列表" -->
          <span class="feature-drawer-title">{{ i18n.featureDrawer }}</span>
          <div class="feature-drawer-header-actions">
            <!-- 按钮提示："管理分类" -->
            <Button
              variant="ghost"
              size="xsmall"
              icon="tagOutline"
              :icon-size="14"
              :title="i18n.manageCategories"
              :aria-pressed="manageMode"
              @click="manageMode = !manageMode"
            />
            <!-- 视图切换：网格 / 列表 -->
            <Button
              variant="ghost"
              size="xsmall"
              :icon="gridMode ? 'list' : 'viewGrid'"
              :icon-size="14"
              :title="gridMode ? i18n.switchToList : i18n.switchToGrid"
              @click="gridMode = !gridMode"
            />
            <!-- 按钮提示："关闭" -->
            <Button
              variant="ghost"
              size="xsmall"
              icon="close"
              :icon-size="14"
              :title="i18n.panelCloseLabel"
              @click="emit('close')"
            />
          </div>
        </div>
        <!-- 写盘失败提示（分类 / 归属写操作回滚后显示） -->
        <div
          v-if="actionError"
          class="feature-drawer-error"
          role="alert"
        >
          {{ actionError }}
        </div>
        <!-- 搜索栏（管理模式下隐藏） -->
        <div
          v-if="!manageMode"
          class="feature-drawer-search"
        >
          <Input
            v-model="searchQuery"
            size="xsmall"
            borderless
            prefix-icon="magnify"
            :placeholder="i18n.searchFeaturePlaceholder"
            clearable
            :aria-label="i18n.searchFeaturePlaceholder"
            @keydown.escape="searchQuery = ''"
          />
        </div>
        <!-- 分类标签栏（全部 / 监控 / 自定义分类） -->
        <div
          v-if="!searchQuery && !manageMode"
          class="feature-drawer-tabs"
          role="group"
          :aria-label="i18n.featureDrawer"
        >
          <Button
            v-for="tab in tabs"
            :key="tab.key"
            :variant="activeGroup === tab.key ? 'primary' : 'ghost'"
            :text="activeGroup !== tab.key"
            size="xsmall"
            :aria-pressed="activeGroup === tab.key"
            @click="activeGroup = tab.key"
          >
            {{ tab.label }}
          </Button>
        </div>
        <!-- 功能列表 -->
        <div
          v-if="!manageMode"
          class="feature-drawer-list"
          :class="{ 'grid-mode': gridMode }"
        >
          <DrawerFeatureItem
            v-for="item in displayItems"
            :key="item.id"
            :item="item"
            :status-bar-visible="statusBarVisible"
            :i18n="i18n"
            @select="handleClick"
            @toggle-status-bar="emit('toggleStatusBar', $event)"
            @assign-category="forwardAssignCategory"
            @toggle-enabled="emit('toggleEnabled', $event)"
          />
          <!-- 空态："未找到匹配功能" / "暂无功能" -->
          <div
            v-if="displayItems.length === 0"
            class="feature-drawer-empty"
          >
            {{ searchQuery ? i18n.noMatchingFeature : i18n.noFeature }}
          </div>
        </div>
        <!-- 分类管理面板 -->
        <div
          v-else
          class="feature-drawer-manage"
        >
          <!-- 现有分类行：重命名 + 成员计数 + 删除 -->
          <div
            v-for="cat in categories"
            :key="cat.id"
            class="feature-drawer-manage-row"
          >
            <Input
              class="manage-input"
              :model-value="cat.name"
              size="xsmall"
              :error="renameErrors[cat.id]"
              :aria-label="i18n.manageCategories"
              @change="onRename(cat.id, String($event))"
              @keydown.enter="($event.target as HTMLInputElement).blur()"
            />
            <!-- 成员计数："N 项" -->
            <span class="manage-count">{{ memberCount(cat.id) }} {{ i18n.itemsCount }}</span>
            <!-- 按钮提示："删除分类" -->
            <Button
              variant="ghost"
              size="xsmall"
              icon="delete"
              :icon-size="14"
              :title="i18n.deleteCategory"
              @click="onDelete(cat.id)"
            />
          </div>
          <!-- 无分类时的提示文案 -->
          <div
            v-if="categories.length === 0"
            class="feature-drawer-empty"
          >
            {{ i18n.noCategoryHint }}
          </div>
          <!-- 底部添加行 -->
          <div class="feature-drawer-manage-add">
            <Input
              v-model="newCategoryName"
              class="manage-input"
              size="xsmall"
              :error="addError"
              :placeholder="i18n.newCategoryPlaceholder"
              :aria-label="i18n.addCategory"
              @keydown.enter="onAdd"
            />
            <!-- 按钮提示："新建分类" -->
            <Button
              variant="ghost"
              size="xsmall"
              icon="plus"
              :icon-size="14"
              :title="i18n.addCategory"
              @click="onAdd"
            />
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import type { FeatureCategoryManager } from "../composables/useFeatureCategories"
import type { FeatureDrawerItem } from "../types/index"
import {
  computed,
  ref,
  watch,
} from "vue"
import Button from "@/components/Button.vue"
import Input from "@/components/Input.vue"
import {
  buildDrawerTabs,
  countCategoryMembers,
  DRAWER_GROUP_ALL,
  DRAWER_GROUP_MONITOR,
  filterDrawerItems,
} from "../utils/featureDrawer"
import DrawerFeatureItem from "./DrawerFeatureItem.vue"

interface Props {
  visible: boolean
  items: FeatureDrawerItem[]
  statusBarVisible?: string[]
  categoryManager: FeatureCategoryManager
  i18n: Record<string, string>
}

const props = withDefaults(defineProps<Props>(), {
  statusBarVisible: () => [],
})
const emit = defineEmits<{
  close: []
  select: [id: string]
  toggleStatusBar: [id: string]
  assignCategory: [id: string, event: MouseEvent]
  toggleEnabled: [id: string]
}>()

const gridMode = ref(true)
const searchQuery = ref("")
const activeGroup = ref(DRAWER_GROUP_ALL)
const manageMode = ref(false)

// 分类管理面板状态
const newCategoryName = ref("")
const addError = ref("")
const renameErrors = ref<Record<string, string>>({})

// 模板友好的解包视图
const categories = computed(() => props.categoryManager.categories.value)
const assignment = computed(() => props.categoryManager.assignment.value)

/** 把校验返回的 i18n 键翻译为文案（键缺失时回退原键，便于定位缺失翻译） */
const translateError = (key: string): string =>
  key ? (props.i18n[key] ?? key) : ""

/** 写盘失败提示（由分类管理器统一记录，所有写操作失败都会回滚并落到这里） */
const actionError = computed(() => translateError(props.categoryManager.lastError.value))

const clearRenameError = (id: string): void => {
  const {
    [id]: _removed,
    ...rest
  } = renameErrors.value
  renameErrors.value = rest
}

const resetTransientState = (): void => {
  searchQuery.value = ""
  activeGroup.value = DRAWER_GROUP_ALL
  manageMode.value = false
  addError.value = ""
  renameErrors.value = {}
  props.categoryManager.clearError()
}

const onAdd = async (): Promise<void> => {
  const error = await props.categoryManager.addCategory(newCategoryName.value)
  addError.value = error === "saveFailed" ? "" : translateError(error)
  if (!error) newCategoryName.value = ""
}

const onRename = async (id: string, name: string): Promise<void> => {
  const error = await props.categoryManager.renameCategory(id, name)
  if (error && error !== "saveFailed") {
    renameErrors.value = {
      ...renameErrors.value,
      [id]: translateError(error),
    }
  } else {
    clearRenameError(id)
  }
}

const onDelete = async (id: string): Promise<void> => {
  await props.categoryManager.removeCategory(id)
  // 同步清理该分类的重命名错误提示，避免孤儿文案残留渲染
  clearRenameError(id)
}

// 成员计数
const memberCount = (categoryId: string): number =>
  countCategoryMembers(assignment.value, categoryId)

// 关闭抽屉时重置搜索、分组与管理状态，避免残留状态导致下次打开时显示不完整
watch(() => props.visible, (val) => {
  if (!val) resetTransientState()
})

// 当前激活的分类被删除时回退到「全部」
watch(categories, (cats) => {
  if (activeGroup.value !== DRAWER_GROUP_ALL
    && activeGroup.value !== DRAWER_GROUP_MONITOR
    && !cats.some((c) => c.id === activeGroup.value)) {
    activeGroup.value = DRAWER_GROUP_ALL
  }
})

// Tab 栏：系统 Tab（全部 / 监控）+ 动态自定义分类
const tabs = computed(() => buildDrawerTabs(categories.value, {
  all: props.i18n.tabAll,
  monitor: props.i18n.tabMonitor,
}))

// 搜索优先，其次按当前分类 Tab 过滤
const displayItems = computed(() => filterDrawerItems(props.items, {
  searchQuery: searchQuery.value,
  activeGroup: activeGroup.value,
  assignment: assignment.value,
  categories: categories.value,
}))

const handleClick = (id: string): void => {
  emit("select", id)
}

const forwardAssignCategory = (id: string, event: MouseEvent): void => {
  emit("assignCategory", id, event)
}
</script>
