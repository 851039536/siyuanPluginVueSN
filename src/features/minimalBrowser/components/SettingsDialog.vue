<!--
  极简浏览器 — 设置弹窗：配置主页网址（自包含：onMounted 加载、保存直接写存储层）
-->
<template>
  <Teleport to="body">
    <Dialog
      class="mb-settings-dialog"
      :visible="true"
      size="small"
      :close-label="closeLabel"
      :close-disabled="saving"
      :dismissable-mask="!saving"
      :close-on-escape="!saving"
      @update:visible="onVisibleChange"
    >
      <template #header="{ headerId }">
        <!-- 弹窗标题："设置" -->
        <DialogHeading
          :title="i18n.settingsTitle ?? ''"
          :title-id="headerId"
        >
          <template #icon>
            <Icon
              icon="mdi:cog-outline"
              height="14"
            />
          </template>
        </DialogHeading>
      </template>
      <!-- 保存期间禁止关闭：在共享动作位内覆盖关闭按钮，保留忙碌态 -->
      <div class="mb-settings-body">
        <div class="mb-settings-field">
          <label class="mb-settings-label">
            <!-- 字段名："主页网址" -->
            {{ i18n.homeUrl }}
          </label>
          <input
            v-model="homeUrl"
            class="mb-settings-input"
            type="text"
            spellcheck="false"
            :placeholder="i18n.homeUrlPlaceholder"
          >
          <span class="mb-settings-desc">
            <!-- 说明："留空时以收藏列表作为主页" -->
            {{ i18n.homeUrlDesc }}
          </span>
        </div>
      </div>

      <template #footer>
        <Button
          variant="ghost"
          size="small"
          :disabled="saving"
          @click="requestClose"
        >
          <!-- 按钮："取消" -->
          {{ i18n.cancel }}
        </Button>
        <Button
          variant="primary"
          size="small"
          :loading="saving"
          @click="handleSave"
        >
          <!-- 按钮："保存" -->
          {{ i18n.save }}
        </Button>
      </template>
    </Dialog>
  </Teleport>
</template>

<script setup lang="ts">
import { Icon } from "@iconify/vue"
import {
  computed,
  onMounted,
  ref,
} from "vue"
import Button from "@/components/Button.vue"
import Dialog from "@/components/Dialog.vue"
import DialogHeading from "@/components/DialogHeading.vue"
import { reportOperation } from "@/utils/operationLog"
import type { I18n } from "../types"
import {
  browserSettings,
  saveBrowserSettings,
} from "../composables/useBrowserState"

const props = defineProps<{
  i18n: I18n
}>()

const emit = defineEmits<{
  (e: "close"): void
  (e: "saved"): void
  (e: "saveFailed"): void
}>()

const homeUrl = ref("")
const saving = ref(false)

/** 关闭按钮无障碍名称：复用既有 i18n 的「取消」，缺失时回退中文 */
const closeLabel = computed(() => props.i18n.cancel || "关闭")

/** 保存期间禁止关闭（关闭按钮已禁用；ESC / 遮罩也同步关闭） */
const requestClose = () => {
  if (saving.value) return
  emit("close")
}

/** 共享 Dialog 的关闭请求（关闭按钮 / Esc / 遮罩）统一转为原 close 事件 */
const onVisibleChange = (visible: boolean) => {
  if (!visible) requestClose()
}

onMounted(() => {
  homeUrl.value = browserSettings.value.homeUrl
})

const handleSave = async () => {
  saving.value = true
  const startedAt = Date.now()
  const spec = {
    module: "minimalBrowser" as const,
    action: "settings.save",
    title: props.i18n.logSaveSettings ?? "",
  }
  try {
    // 只传 homeUrl，保存函数内部与当前设置合并
    const ok = await saveBrowserSettings({ homeUrl: homeUrl.value.trim() })
    // 分支调用：三元表达式会让实参退化成 "saved" | "saveFailed" 联合，无法匹配任一重载
    if (ok) {
      reportOperation(spec, { outcome: "success", durationMs: Date.now() - startedAt })
      emit("saved")
    } else {
      reportOperation(spec, {
        outcome: "failed",
        error: props.i18n.saveFailed ?? "",
        durationMs: Date.now() - startedAt,
      })
      emit("saveFailed")
    }
  } catch (error) {
    reportOperation(spec, {
      outcome: "failed",
      error: props.i18n.saveFailed ?? "",
      durationMs: Date.now() - startedAt,
    })
    throw error
  } finally {
    saving.value = false
  }
}
</script>

<style lang="scss">
@use '../styles/SettingsDialog.scss';
</style>
