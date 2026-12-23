<!-- 在指定提交上打 Tag 的弹窗（LOG Tab 行内入口） -->
<template>
  <Teleport to="body">
    <Dialog
      class="gp-tagc-dialog"
      :visible="true"
      :dismissable-mask="true"
      :close-label="i18n.close"
      @update:visible="emit('close')"
    >
      <template #header="{ headerId }">
        <!-- 弹窗标题："在此提交上打 Tag" -->
        <DialogHeading
          :title="i18n.tagOnCommitTitle"
          :title-id="headerId"
        />
      </template>

      <div class="gp-dialog-body">
        <!-- 元信息：项目名 + 提交 hash（完整 40 位，word-break 防溢出；悬停复制） -->
        <div class="gp-tagc-meta">
          <span class="gp-tagc-project">{{ target.projectName }}</span>
          <!-- "提交" -->
          <span class="gp-tagc-label">{{ i18n.tagOnCommitHash }}</span>
          <span
            class="gp-tagc-hash"
            role="button"
            tabindex="0"
            :title="i18n.copyHash"
            :aria-label="i18n.copyHash"
            @click="copyHash"
            @keydown.enter.prevent="copyHash"
            @keydown.space.prevent="copyHash"
          >{{ copied ? i18n.copied : target.hash }}</span>
        </div>

        <!-- 原提交信息 -->
        <pre class="gp-tagc-message">{{ target.message }}</pre>

        <!-- 该提交已有的 Tag -->
        <div
          v-if="target.existingTags.length"
          class="gp-tagc-block"
        >
          <!-- 标签："已有 Tag" -->
          <label class="gp-label">{{ i18n.commitTagsLabel }}</label>
          <div class="gp-tagc-existing">
            <span
              v-for="tag in target.existingTags"
              :key="tag"
              class="gp-tagc-chip"
            >
              <Icon
                icon="mdi:tag-outline"
                height="10"
              />
              {{ tag }}
            </span>
          </div>
        </div>

        <!-- Tag 名称输入 -->
        <div class="gp-tagc-block">
          <Input
            v-model="tagName"
            size="xsmall"
            :placeholder="i18n.tagNamePlaceholder"
            @keydown.enter="create"
          />
          <!-- 注解输入（可选） -->
          <Input
            v-model="tagMessage"
            size="xsmall"
            :placeholder="i18n.tagMsgPlaceholder"
            @keydown.enter="create"
          />
        </div>
      </div>

      <template #footer>
        <div class="gp-dialog-footer">
          <div class="gp-grow" />
          <button
            class="vp-btn vp-btn--ghost vp-btn--sm"
            @click="emit('close')"
          >
            {{ i18n.cancel }}
          </button>
          <button
            class="vp-btn vp-btn--primary vp-btn--sm"
            :disabled="!tagName.trim()"
            @click="create"
          >
            <Icon
              icon="mdi:tag-plus-outline"
              height="12"
            />
            <span>{{ i18n.createTag }}</span>
          </button>
        </div>
      </template>
    </Dialog>
  </Teleport>
</template>

<script setup lang="ts">
import { Icon } from "@iconify/vue"
import { ref } from "vue"
import Dialog from "@/components/Dialog.vue"
import DialogHeading from "@/components/DialogHeading.vue"
import Input from "@/components/Input.vue"
import { copyToClipboard } from "@/utils/domUtils"
import { useCopyFeedback } from "../../composables/useCopyFeedback"

const props = defineProps<{
  i18n: Record<string, any>
  target: {
    projectName: string
    hash: string
    message: string
    existingTags: string[]
  }
}>()

const emit = defineEmits<{
  create: [name: string, message?: string]
  close: []
}>()

const tagName = ref("")
const tagMessage = ref("")

/** hash 徽章复制反馈（2s「已复制」文案；定时器清理由 composable 承担） */
const {
  copied,
  notifyCopied,
} = useCopyFeedback()

/** 点击 hash 徽章复制完整哈希（git 定位/分享用） */
async function copyHash() {
  const ok = await copyToClipboard(props.target.hash)
  if (ok) notifyCopied()
}

function create() {
  const name = tagName.value.trim()
  if (!name) return
  emit("create", name, tagMessage.value.trim() || undefined)
}
</script>

<style lang="scss">
@use "../../styles/TagCommitDialog.scss";
</style>
