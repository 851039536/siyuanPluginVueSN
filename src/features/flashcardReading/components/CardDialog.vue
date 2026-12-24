<!-- 单词阅读功能 - 卡片创建/编辑弹窗（自包含：内部持有表单状态并直接调用 storage 持久化） -->
<template>
  <Teleport to="body">
    <Dialog
      :visible="visible"
      :close-label="t.close"
      size="medium"
      dismissable-mask
      @update:visible="onVisibleChange"
    >
      <template #header="{ headerId }">
        <DialogHeading
          :title="editingCard ? t.editCard : t.addCard"
          :title-id="headerId"
        >
          <template #icon>
            <Icon
              icon="mdi:card-text-outline"
              height="14"
            />
          </template>
        </DialogHeading>
      </template>

      <!-- 表单区：标题 / 内容 / 类别 -->
      <div class="card-dialog__body">
        <!-- 标题输入（占位："标题（不可重复）"） -->
        <Input
          v-model="formData.title"
          :label="t.title"
          :placeholder="t.titlePlaceholder"
          :error="formErrors.title"
          size="small"
          required
          @input="handleTitleInput"
          @blur="validateTitle"
        />
        <!-- 内容输入（占位："内容"） -->
        <Textarea
          v-model="formData.content"
          :label="t.content"
          :placeholder="t.contentPlaceholder"
          :maxlength="1000"
          :show-count="true"
          :rows="8"
          size="small"
        />
        <FormField
          :label="t.category"
          size="small"
        >
          <div class="category-input-group">
            <Select
              v-model="formData.category"
              :options="categoryOptions"
              size="small"
              @change="handleCategorySelect"
            />
            <!-- 自定义类别输入（占位："输入自定义类别"） -->
            <Input
              v-if="formData.category === '__custom__'"
              v-model="customCategory"
              :placeholder="t.customCategoryPlaceholder"
              class="custom-category-input"
              size="small"
            />
          </div>
        </FormField>
      </div>
      <!-- 底部操作栏："取消" / "保存" -->
      <template #footer>
        <div class="card-dialog__footer">
          <Button
            variant="secondary"
            @click="emit('close')"
          >
            {{ t.cancel }}
          </Button>
          <Button
            variant="primary"
            :disabled="!isFormValid"
            @click="save"
          >
            {{ t.save }}
          </Button>
        </div>
      </template>
    </Dialog>
  </Teleport>
</template>

<script setup lang="ts">
import type { Plugin } from "siyuan"
import type {
  CreateFlashcardDTO,
  Flashcard,
  FormErrors,
  I18n,
} from "../types"
import type { SelectOption } from "@/components/Select.vue"
import { Icon } from "@iconify/vue"
import { showMessage } from "siyuan"
import {
  computed,
  ref,
  watch,
} from "vue"
import Button from "@/components/Button.vue"
import Dialog from "@/components/Dialog.vue"
import DialogHeading from "@/components/DialogHeading.vue"
import FormField from "@/components/FormField.vue"
import Input from "@/components/Input.vue"
import Select from "@/components/Select.vue"
import Textarea from "@/components/Textarea.vue"
import { emitCustomEvent } from "@/utils/eventBus"
import { reportOperation } from "@/utils/operationLog"
import { getErrorMessage } from "@/utils/stringUtils"
import { useFlashcardStorage } from "../composables/useFlashcardStorage"
import { useI18n } from "../composables/useI18n"
import { CARD_CONFIG } from "../types"
import { ERR_TITLE_EXISTS } from "../types/storage"

const props = defineProps<{
  visible: boolean
  editingCard: Flashcard | null
  i18n: I18n
  plugin: Plugin
}>()

const emit = defineEmits<{
  close: []
  saved: []
}>()

const t = useI18n(props.i18n)

// 共享 storage 单例：与 Dock 面板复用同一实例与类别数据
const { storage, categories } = useFlashcardStorage(props.plugin)

const formData = ref<CreateFlashcardDTO>({
  title: "",
  content: "",
  category: "",
})
const formErrors = ref<FormErrors>({})
const customCategory = ref("")

const allCategories = computed(() => {
  const uniqueCategories = new Set([
    ...CARD_CONFIG.PRESET_CATEGORIES,
    ...categories.value,
  ])
  return Array.from(uniqueCategories).sort()
})

const categoryOptions = computed<SelectOption[]>(() => [
  {
    value: "",
    label: t.value.selectCategory,
  },
  {
    value: "__custom__",
    label: t.value.customCategory,
  },
  ...allCategories.value.map((cat) => ({
    value: cat,
    label: cat,
  })),
])

const isFormValid = computed(() => {
  const hasValidCategory =
    formData.value.category === "__custom__"
      ? customCategory.value.trim() !== ""
      : formData.value.category.trim() !== ""

  return (
    formData.value.title.trim() !== ""
    && formData.value.content.trim() !== ""
    && hasValidCategory
    && Object.keys(formErrors.value).length === 0
  )
})

/** 共享 Dialog 的统一关闭请求（关闭按钮 / Esc / 遮罩） */
const onVisibleChange = (visible: boolean) => {
  if (!visible) emit("close")
}

// 弹窗打开时初始化表单：编辑模式回填卡片数据，新建模式清空
watch(
  () => props.visible,
  (visible) => {
    if (!visible) return
    formErrors.value = {}
    const card = props.editingCard
    if (card) {
      const isCustomCategory = !CARD_CONFIG.PRESET_CATEGORIES.includes(card.category)
      formData.value = {
        title: card.title,
        content: card.content,
        category: isCustomCategory ? "__custom__" : card.category,
      }
      customCategory.value = isCustomCategory ? card.category : ""
    } else {
      formData.value = {
        title: "",
        content: "",
        category: "",
      }
      customCategory.value = ""
    }
  },
)

const handleTitleInput = () => {
  if (formErrors.value.title) {
    delete formErrors.value.title
  }
}

const validateTitle = async () => {
  if (!formData.value.title.trim()) {
    formErrors.value.title = t.value.titleEmpty
    return
  }

  if (props.editingCard && formData.value.title === props.editingCard.title) {
    delete formErrors.value.title
    return
  }

  try {
    const isUnique = await storage.isTitleUnique(
      formData.value.title,
      props.editingCard?.id,
    )

    if (!isUnique) {
      formErrors.value.title = t.value.titleDuplicate
    } else {
      delete formErrors.value.title
    }
  } catch {
    showMessage(t.value.loadFailed, 3000, "error")
  }
}

const handleCategorySelect = () => {
  if (formData.value.category === "__custom__") {
    customCategory.value = ""
  }
}

const save = async () => {
  await validateTitle()

  if (!isFormValid.value) {
    return
  }

  const categoryToSave =
    formData.value.category === "__custom__"
      ? customCategory.value.trim()
      : formData.value.category

  if (!categoryToSave) {
    showMessage(t.value.selectCategory, 2000, "error")
    return
  }

  try {
    const cardData = {
      ...formData.value,
      category: categoryToSave,
    }
    const buildSaveSpec = (mode: string) => ({
      module: "flashcardReading" as const,
      action: "card.save",
      title: t.value.logSaveCard,
      facts: [{ label: t.value.logFactMode, value: mode }],
    })

    if (props.editingCard) {
      const editingId = props.editingCard.id
      const logSpec = buildSaveSpec(t.value.logModeEdit)
      try {
        const ok = await storage.updateCard(editingId, cardData)
        reportOperation(logSpec, {
          outcome: ok ? "success" : "failed",
          error: ok ? undefined : t.value.saveFailed,
        })
      } catch (error) {
        reportOperation(logSpec, { outcome: "failed", error: t.value.saveFailed })
        throw error
      }
      showMessage(t.value.updateSuccess, 2000, "info")
    } else {
      const logSpec = buildSaveSpec(t.value.logModeCreate)
      try {
        await storage.createCard(cardData)
        reportOperation(logSpec, { outcome: "success" })
      } catch (error) {
        reportOperation(logSpec, { outcome: "failed", error: t.value.saveFailed })
        throw error
      }
      showMessage(t.value.createSuccess, 2000, "info")
    }

    // 广播数据变更，驱动 Dock/弹窗共享状态刷新
    emitCustomEvent("flashcardDataChanged")
    emit("saved")
  } catch (error: unknown) {
    const message = getErrorMessage(error)
    showMessage(
      message === ERR_TITLE_EXISTS ? t.value.titleDuplicate : t.value.saveFailed,
      3000,
      "error",
    )
  }
}
</script>

<style scoped lang="scss">
@use '../styles/CardDialog.scss';
</style>
