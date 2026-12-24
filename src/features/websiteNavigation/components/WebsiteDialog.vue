<!--
  网站导航 — 添加/编辑弹窗
-->
<template>
  <Teleport to="body">
    <Dialog
      class="wn-dialog"
      :visible="visible"
      size="small"
      :close-disabled="saving"
      :dismissable-mask="!saving"
      :close-on-escape="!saving"
      @update:visible="handleDialogVisible"
    >
      <template #header="{ headerId }">
        <!-- 弹窗标题：添加网站/编辑网站 -->
        <DialogHeading
          :title="isEdit ? i18n.editWebsite : i18n.addWebsite"
          :title-id="headerId"
        />
      </template>
      <!-- 保存期间禁止关闭：在共享动作位内覆盖关闭按钮，保留忙碌态 -->
      <div class="wn-dialog-body">
        <div class="wn-form-group">
          <!-- 名称 -->
          <label class="wn-label">{{ i18n.name }}</label>
          <Input
            v-model="form.name"
            type="text"
            size="small"
            :placeholder="i18n.namePlaceholder"
            required
          />
        </div>
        <div class="wn-form-group">
          <!-- 网址 -->
          <label class="wn-label">{{ i18n.url }}</label>
          <Input
            v-model="form.url"
            type="text"
            size="small"
            :placeholder="i18n.urlPlaceholder"
            required
          />
        </div>
        <div class="wn-form-group">
          <!-- 类别 -->
          <label class="wn-label">{{ i18n.category }}</label>
          <Select
            v-model="form.category"
            size="small"
            :options="categoryOptions"
          />
        </div>
        <div class="wn-form-group">
          <!-- 描述 -->
          <label class="wn-label">{{ i18n.description }}</label>
          <Input
            v-model="form.description"
            type="text"
            size="small"
            :placeholder="i18n.descriptionPlaceholder"
          />
        </div>
      </div>
      <template #footer>
        <div class="wn-dialog-footer">
          <!-- 取消 -->
          <Button
            variant="ghost"
            @click="handleClose"
          >
            {{ i18n.cancel }}
          </Button>
          <!-- 保存 -->
          <Button
            variant="primary"
            :disabled="!form.name.trim() || !form.url.trim()"
            :loading="saving"
            @click="handleSave"
          >
            {{ i18n.save }}
          </Button>
        </div>
      </template>
    </Dialog>
  </Teleport>
</template>

<script setup lang="ts">
import type { I18n } from "../types"
import type {
  CreateWebsiteDTO,
  WebsiteEntry,
} from "@/utils/sharedStorage/websiteStorage"
import { DEFAULT_CATEGORY_ID } from "@/utils/sharedStorage/websiteStorage"
import {
  computed,
  reactive,
  ref,
  watch,
} from "vue"
import { showMessage } from "siyuan"
import Button from "@/components/Button.vue"
import Dialog from "@/components/Dialog.vue"
import DialogHeading from "@/components/DialogHeading.vue"
import Input from "@/components/Input.vue"
import Select from "@/components/Select.vue"
import {
  reportOperation,
} from "@/utils/operationLog"
import {
  categories,
  createEntry,
  entries,
  updateEntry,
} from "../composables/useWebsiteNavigation"

const props = defineProps<{
  visible: boolean
  i18n: I18n
  entryId: string | null
}>()

const emit = defineEmits<{
  (e: "close"): void
  (e: "saved"): void
}>()

const isEdit = computed(() => !!props.entryId)
const saving = ref(false)

const currentEntry = computed<WebsiteEntry | null>(() =>
  props.entryId ? entries.value.find((e) => e.id === props.entryId) ?? null : null,
)

const initForm = (): CreateWebsiteDTO => ({
  name: currentEntry.value?.name || "",
  url: currentEntry.value?.url || "",
  category: currentEntry.value?.category || DEFAULT_CATEGORY_ID,
  description: currentEntry.value?.description || "",
})

const form = reactive<CreateWebsiteDTO>(initForm())

watch(
  () => props.visible,
  (visible) => {
    if (visible) {
      Object.assign(form, initForm())
    }
  },
)

const categoryOptions = computed(() =>
  categories.value.map((c) => ({
    value: c.id,
    label: c.name,
  })),
)

const handleSave = async () => {
  if (!form.name.trim() || !form.url.trim() || saving.value) return

  saving.value = true
  const startedAt = Date.now()
  const spec = {
    module: "websiteNavigation" as const,
    action: props.entryId ? "website.update" : "website.create",
    title: (props.entryId ? props.i18n.editWebsite : props.i18n.addWebsite) ?? "",
    target: form.name.trim(),
  }
  try {
    if (props.entryId) {
      const ok = await updateEntry(props.entryId, form)
      if (!ok) {
        showMessage(props.i18n.saveFailed ?? "", 3000, "error")
        return
      }
      reportOperation(spec, { outcome: "success", durationMs: Date.now() - startedAt })
      showMessage(props.i18n.updateSuccess ?? "", 2000, "info")
    } else {
      await createEntry(form)
      reportOperation(spec, { outcome: "success", durationMs: Date.now() - startedAt })
      showMessage(props.i18n.createSuccess ?? "", 2000, "info")
    }
    emit("saved")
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

const handleClose = () => {
  if (saving.value) return
  emit("close")
}

/** 共享 Dialog 的关闭请求（遮罩 / 关闭按钮 / Esc）统一回到原忙碌保护 */
const handleDialogVisible = (next: boolean): void => {
  if (!next) handleClose()
}
</script>

<style lang="scss">
@use '../styles/index.scss';
</style>
