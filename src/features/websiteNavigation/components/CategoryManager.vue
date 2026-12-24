<!--
  网站导航 — 分类管理弹窗
-->
<template>
  <Teleport to="body">
    <Dialog
      class="wn-dialog wn-category-manager"
      :visible="visible"
      size="small"
      :close-disabled="busy"
      :dismissable-mask="!busy"
      :close-on-escape="!busy"
      @update:visible="handleDialogVisible"
    >
      <template #header="{ headerId }">
        <!-- 管理类别 -->
        <DialogHeading
          :title="i18n.manageCategories"
          :title-id="headerId"
        />
      </template>
      <!-- 添加 / 删除进行中禁止关闭：在共享动作位内覆盖关闭按钮，保留忙碌态 -->
      <div class="wn-dialog-body">
        <div class="wn-add-category-row">
          <!-- 类别名称 -->
          <Input
            v-model="catName"
            type="text"
            :placeholder="i18n.categoryName"
            size="small"
          />
          <div class="color-picker">
            <button
              v-for="color in PRESET_CATEGORY_COLORS"
              :key="color"
              class="color-option"
              :class="{ selected: catColor === color }"
              :style="{ backgroundColor: color }"
              @click="catColor = color"
            />
          </div>
          <!-- 添加 -->
          <Button
            icon="add"
            variant="primary"
            size="xsmall"
            :disabled="!catName.trim()"
            :loading="saving"
            @click="handleAdd"
          >
            {{ i18n.add }}
          </Button>
        </div>
        <div class="wn-category-list">
          <div
            v-for="cat in categories"
            :key="cat.id"
            class="wn-category-row"
          >
            <span
              class="cat-dot"
              :style="{ backgroundColor: cat.color }"
            ></span>
            <span class="cat-name">{{ cat.name }}</span>
            <Button
              v-if="cat.id !== DEFAULT_CATEGORY_ID"
              icon="delete"
              variant="ghost"
              size="xsmall"
              :loading="removingId === cat.id"
              @click="handleRemove(cat.id)"
            />
            <!-- 默认分类标记 -->
            <span
              v-else
              class="default-badge"
            >{{ i18n.defaultBadge }}</span>
          </div>
        </div>
      </div>
    </Dialog>
  </Teleport>
</template>

<script setup lang="ts">
import type { I18n } from "../types"
import {
  computed,
  ref,
} from "vue"
import { showMessage } from "siyuan"
import Button from "@/components/Button.vue"
import Dialog from "@/components/Dialog.vue"
import DialogHeading from "@/components/DialogHeading.vue"
import Input from "@/components/Input.vue"
import {
  reportOperation,
} from "@/utils/operationLog"
import {
  DEFAULT_CATEGORY_ID,
  PRESET_CATEGORY_COLORS,
} from "@/utils/sharedStorage/websiteStorage"
import {
  addCategory,
  categories,
  removeCategory,
} from "../composables/useWebsiteNavigation"

const props = defineProps<{
  visible: boolean
  i18n: I18n
}>()

const emit = defineEmits<{
  (e: "close"): void
}>()

const catName = ref("")
const catColor = ref<string>(PRESET_CATEGORY_COLORS[0])
const saving = ref(false)
const removingId = ref<string | null>(null)
/** 添加 / 删除进行中：禁止关闭（与原 handleClose 的拦截一致） */
const busy = computed(() => saving.value || removingId.value !== null)

const resetForm = () => {
  catName.value = ""
  catColor.value = PRESET_CATEGORY_COLORS[0]
}

const handleAdd = async () => {
  const name = catName.value.trim()
  if (!name || saving.value) return

  saving.value = true
  const startedAt = Date.now()
  const spec = {
    module: "websiteNavigation" as const,
    action: "category.create",
    title: props.i18n.logAddCategory ?? "",
    target: name,
  }
  try {
    const ok = await addCategory(name, catColor.value)
    if (!ok) {
      showMessage(props.i18n.categoryExists ?? "", 2000, "error")
      return
    }
    reportOperation(spec, { outcome: "success", durationMs: Date.now() - startedAt })
    resetForm()
  } catch {
    reportOperation(spec, {
      outcome: "failed",
      error: props.i18n.saveFailed ?? "",
      durationMs: Date.now() - startedAt,
    })
    showMessage(props.i18n.saveFailed ?? "", 3000, "error")
  } finally {
    saving.value = false
  }
}

const handleRemove = async (id: string) => {
  if (removingId.value) return

  removingId.value = id
  const startedAt = Date.now()
  const spec = {
    module: "websiteNavigation" as const,
    action: "category.delete",
    title: props.i18n.logRemoveCategory ?? "",
    target: categories.value.find((c) => c.id === id)?.name ?? "",
  }
  try {
    const ok = await removeCategory(id)
    if (!ok) {
      showMessage(props.i18n.categoryNotEmpty ?? "", 2000, "error")
      return
    }
    reportOperation(spec, { outcome: "success", durationMs: Date.now() - startedAt })
  } catch {
    reportOperation(spec, {
      outcome: "failed",
      error: props.i18n.saveFailed ?? "",
      durationMs: Date.now() - startedAt,
    })
    showMessage(props.i18n.saveFailed ?? "", 3000, "error")
  } finally {
    removingId.value = null
  }
}

const handleClose = () => {
  if (saving.value || removingId.value) return
  resetForm()
  emit("close")
}

/** 共享 Dialog 的关闭请求（遮罩 / 关闭按钮 / Esc）统一回到原忙碌保护 */
const handleDialogVisible = (next: boolean): void => {
  if (!next) handleClose()
}
</script>

<style lang="scss">
@use '../styles/CategoryManager.scss';
@use '../styles/index.scss';
</style>
