<!-- gitPush 设置弹窗「推送与链接」分组：推送分支模式 + PR 基线分支 -->
<template>
  <section class="gp-set-section">
    <!-- 分组标题："推送与链接" -->
    <div class="gp-set-section-title">{{ i18n.settingsGroupPushLink }}</div>
    <!-- 推送分支模式（radio 切换即时保存） -->
    <div class="gp-set-row">
      <!-- 设置项标签："推送分支模式"（tooltip："仅当前分支模式更快，避免推送无变更的其他分支"） -->
      <label
        class="gp-set-label"
        :title="i18n.pushBranchHint"
      >{{ i18n.pushBranchModeLabel }}</label>
      <!-- 分支模式单选组（同组共用 name，方向键与 ARIA 语义方生效） -->
      <div class="gp-set-radio-group">
        <RadioButton
          class="gp-set-radio"
          name="gp-push-branch-mode"
          :model-value="pushBranchMode"
          value="all"
          size="xsmall"
          :label="i18n.pushBranchAllOpt"
          @update:model-value="onBranchModeChange"
        />
        <RadioButton
          class="gp-set-radio"
          name="gp-push-branch-mode"
          :model-value="pushBranchMode"
          value="head"
          size="xsmall"
          :label="i18n.pushBranchHeadOpt"
          @update:model-value="onBranchModeChange"
        />
      </div>
    </div>
    <!-- Compare 基线分支（失焦/回车即时保存） -->
    <div class="gp-set-row">
      <!-- 设置项标签："PR 基线分支"（tooltip："Compare 深链使用的基线分支，默认 main"） -->
      <label
        class="gp-set-label"
        :title="i18n.compareBaseHint"
      >{{ i18n.compareBaseLabel }}</label>
      <Input
        :model-value="compareDraft"
        size="xsmall"
        class="gp-set-text-input"
        :placeholder="i18n.compareBasePlaceholder"
        @update:model-value="compareDraft = String($event ?? '')"
        @blur="commitCompare"
        @keydown.enter="commitCompare"
      />
    </div>
    <!-- Gitea 站点地址（失焦/回车即时保存；留空恢复默认） -->
    <div class="gp-set-row">
      <!-- 设置项标签："Gitea 站点地址" -->
      <label
        class="gp-set-label"
        :title="i18n.giteaSiteHint"
      >{{ i18n.giteaSiteLabel }}</label>
      <Input
        :model-value="giteaDraft"
        size="xsmall"
        class="gp-set-text-input gp-set-url-input"
        :placeholder="i18n.giteaSitePlaceholder"
        :hint="i18n.giteaSiteHint"
        :error="giteaError"
        @update:model-value="onGiteaInput"
        @blur="commitGiteaSite"
        @keydown.enter="commitGiteaSite"
      />
    </div>
  </section>
</template>

<script setup lang="ts">
// 推送与链接分组：分支模式即时保存，基线分支与 Gitea 站点地址失焦/回车提交
import { ref, watch } from "vue"
import Input from "@/components/Input.vue"
import RadioButton from "@/components/RadioButton.vue"
import { normalizeGiteaSiteUrl, resolveGiteaSiteUrl } from "../../../utils/platform"

const props = defineProps<{
  i18n: Record<string, any>
  pushBranchMode: "all" | "head"
  compareBaseBranch: string
  /** 当前生效的 Gitea 站点地址（已归一化；空串由父级解析为默认） */
  giteaSiteUrl: string
}>()

const emit = defineEmits<{
  saveBranchMode: [mode: "all" | "head"]
  saveCompareBase: [value: string]
  /** 空串代表恢复默认；非空值已通过父级最终校验 */
  saveGiteaSiteUrl: [value: string]
}>()

/** Compare 基线本地草稿（父级值变化时同步，如首次异步加载完成） */
const compareDraft = ref(props.compareBaseBranch || "main")

watch(() => props.compareBaseBranch, (v) => {
  compareDraft.value = v || "main"
})

/** Select/RadioButton 载荷收窄为分支模式：非枚举值回退 "head"（与默认行为一致） */
function onBranchModeChange(value: unknown) {
  emit("saveBranchMode", value === "all" ? "all" : "head")
}

/** 提交基线分支：空值回退 main，避免生成坏链接；值未变不写存储 */
function commitCompare() {
  const next = compareDraft.value.trim() || "main"
  compareDraft.value = next
  if (next !== (props.compareBaseBranch || "main")) emit("saveCompareBase", next)
}

/** Gitea 站点地址草稿（父级保存成功后同步归一化值） */
const giteaDraft = ref(props.giteaSiteUrl || resolveGiteaSiteUrl(""))
/** 非空但非法的地址就地提示；不触发保存 */
const giteaError = ref("")

watch(() => props.giteaSiteUrl, (v) => {
  giteaDraft.value = v || resolveGiteaSiteUrl("")
  giteaError.value = ""
})

function onGiteaInput(value: unknown) {
  giteaDraft.value = String(value ?? "")
  if (giteaError.value) giteaError.value = ""
}

/** 留空恢复默认，非空地址必须 http/https；非法时保留草稿并显示错误，不写存储 */
function commitGiteaSite() {
  const raw = giteaDraft.value.trim()
  if (!raw) {
    const fallback = resolveGiteaSiteUrl("")
    giteaError.value = ""
    giteaDraft.value = fallback
    if (props.giteaSiteUrl !== fallback) emit("saveGiteaSiteUrl", "")
    return
  }
  const normalized = normalizeGiteaSiteUrl(raw)
  if (!normalized) {
    giteaError.value = props.i18n.giteaSiteInvalid
    return
  }
  giteaError.value = ""
  giteaDraft.value = normalized
  if (normalized !== props.giteaSiteUrl) emit("saveGiteaSiteUrl", normalized)
}
</script>
