<!-- 文档分析功能 - 设置弹窗平台管理分区（平台增删/上下移/恢复默认/校验） -->
<template>
  <section class="settings-section">
    <div
      v-for="(p, idx) in localPlatforms"
      :key="idx"
      class="platform-row"
      :class="{ 'platform-row--hidden': p.hidden }"
    >
      <!-- 完整发布判定切换（undefined 视为参与判定）与可见性切换收在行尾控件组，精简列数 -->
      <!-- 名称 -->
      <span class="cell-field cell-name">
        <Input
          class="cell-input"
          :class="{ 'cell-input--error': getError(idx, 'name') }"
          :model-value="p.name"
          size="xsmall"
          placeholder="CSDN"
          :aria-label="i18n.platformNameLabel"
          @update:model-value="(v) => updateField(idx, 'name', v)"
        />
      </span>

      <!-- ID -->
      <span class="cell-field cell-id">
        <Input
          class="cell-input cell-input--mono"
          :class="{ 'cell-input--error': getError(idx, 'id') }"
          :model-value="p.id"
          size="xsmall"
          placeholder="csdn"
          :aria-label="i18n.platformIdLabel"
          @update:model-value="(v) => updateField(idx, 'id', v)"
        />
      </span>

      <!-- 匹配关键词 -->
      <span class="cell-field cell-matchers">
        <Input
          class="cell-input cell-input--mono"
          :model-value="p.matchers.join(', ')"
          size="xsmall"
          placeholder="csdn, csdnblog"
          :aria-label="i18n.platformMatchersLabel"
          @update:model-value="(v) => updateField(idx, 'matchers', v)"
        />
      </span>

      <!-- 行尾控件组：判定/可见性开关 + 排序/删除操作 -->
      <span class="cell-controls">
        <Button
          class="row-btn-icon fullcheck-toggle"
          :class="{ active: p.fullCheck !== false }"
          variant="ghost"
          size="xsmall"
          dense
          :icon="p.fullCheck !== false ? 'checkCircle' : 'circleOutline'"
          :title="p.fullCheck !== false ? i18n.platformFullCheckOn : i18n.platformFullCheckOff"
          @click="toggleFullCheck(idx)"
        />
        <Button
          class="row-btn-icon"
          variant="ghost"
          size="xsmall"
          dense
          :icon="p.hidden ? 'eyeOff' : 'eye'"
          :title="p.hidden ? i18n.platformUnhide : i18n.platformHide"
          @click="toggleHidden(idx)"
        />
        <span class="cell-controls-divider" />
        <Button
          class="row-btn-icon"
          variant="ghost"
          size="xsmall"
          dense
          icon="chevronUp"
          :disabled="idx === 0"
          :title="i18n.moveUp"
          @click="moveUp(idx)"
        />
        <Button
          class="row-btn-icon"
          variant="ghost"
          size="xsmall"
          dense
          icon="chevronDown"
          :disabled="idx === localPlatforms.length - 1"
          :title="i18n.moveDown"
          @click="moveDown(idx)"
        />
        <Button
          class="row-btn-icon row-btn-icon--danger"
          variant="ghost"
          size="xsmall"
          dense
          icon="deleteOutline"
          :title="i18n.delete"
          @click="removePlatform(idx)"
        />
      </span>
    </div>

    <!-- 空状态 -->
    <div
      v-if="localPlatforms.length === 0"
      class="platform-empty"
    >
      <Icon icon="mdi:cloud-off-outline" />
      <span>{{ i18n.platformEmpty }}</span>
    </div>

    <!-- 平台操作栏 -->
    <div class="platform-actions">
      <Button
        variant="ghost"
        size="xsmall"
        dense
        icon="plus"
        @click="addPlatform"
      >
        {{ i18n.addPlatform }}
      </Button>
      <Button
        variant="ghost"
        size="xsmall"
        dense
        icon="refreshLeft"
        :title="i18n.resetDefaultTitle"
        @click="resetToDefault"
      >
        {{ i18n.resetDefault }}
      </Button>
    </div>
  </section>
</template>

<script setup lang="ts">
import { Icon } from "@iconify/vue"
import { ref, watch } from "vue"
import Button from "@/components/Button.vue"
import Input from "@/components/Input.vue"
import type { DocI18n, PlatformMeta } from "../../types/index"
import { DEFAULT_PLATFORM_META } from "../../types/index"

interface Props {
  visible: boolean
  /** docAnalysis 分片 i18n（校验/操作提示文案） */
  i18n: DocI18n
}

const props = defineProps<Props>()

/** 平台列表（v-model:platforms，编辑副本即时回写父级 draft） */
const platforms = defineModel<PlatformMeta[]>("platforms", { required: true })
/** 校验是否通过（v-model:valid，保存按钮禁用条件） */
const valid = defineModel<boolean>("valid", { required: true })

/** 平台编辑副本（打开/首次挂载时深拷贝初始化，编辑即时回写） */
const localPlatforms = ref<PlatformMeta[]>([])

watch(() => props.visible, (v) => {
  if (v) {
    localPlatforms.value = platforms.value.map((p) => ({ ...p, matchers: [...p.matchers] }))
    validate()
  }
}, { immediate: true })

const errors = ref<Set<string>>(new Set())

/** 校验：id 非空且唯一、name 非空；结果经 v-model:valid 同步父级（保存按钮禁用条件） */
function validate() {
  const ids = new Set<string>()
  const errs = new Set<string>()
  for (let i = 0; i < localPlatforms.value.length; i++) {
    const p = localPlatforms.value[i]
    const idTrim = p.id.trim()
    if (!idTrim) {
      errs.add(`${i}:id:empty`)
    } else if (ids.has(idTrim)) {
      errs.add(`${i}:id:dup`)
    }
    ids.add(idTrim)
    if (!p.name.trim()) {
      errs.add(`${i}:name:empty`)
    }
  }
  errors.value = errs
  valid.value = errs.size === 0 && localPlatforms.value.length > 0
}

function getError(idx: number, field: string): boolean {
  if (field === "id") return errors.value.has(`${idx}:id:empty`) || errors.value.has(`${idx}:id:dup`)
  if (field === "name") return errors.value.has(`${idx}:name:empty`)
  return false
}

/** 编辑变更统一出口：校验 + 回传父级副本 */
function commit() {
  validate()
  platforms.value = localPlatforms.value.map((p) => ({ ...p, matchers: [...p.matchers] }))
}

/** 字段回写（Input 载荷为 string | number | null；matchers 支持中英文逗号分隔） */
function updateField(idx: number, field: "name" | "id" | "matchers", value: string | number | null) {
  const text = value === null ? "" : String(value)
  if (field === "matchers") {
    localPlatforms.value[idx].matchers = text.split(/[,，]/).map((s) => s.trim()).filter(Boolean)
  }
  else {
    localPlatforms.value[idx][field] = text
  }
  commit()
}

function addPlatform() {
  localPlatforms.value.push({ id: "", matchers: [], name: "", url: "", fullCheck: true })
  commit()
}

function removePlatform(idx: number) {
  localPlatforms.value.splice(idx, 1)
  commit()
}

function toggleHidden(idx: number) {
  localPlatforms.value[idx].hidden = !localPlatforms.value[idx].hidden
  commit()
}

function toggleFullCheck(idx: number) {
  // 默认参与判定（undefined 视为 true），显式置 false 表示不参与
  localPlatforms.value[idx].fullCheck = localPlatforms.value[idx].fullCheck === false
  commit()
}

function moveUp(idx: number) {
  if (idx <= 0) return
  const arr = localPlatforms.value
  ;[arr[idx - 1], arr[idx]] = [arr[idx], arr[idx - 1]]
  commit()
}

function moveDown(idx: number) {
  if (idx >= localPlatforms.value.length - 1) return
  const arr = localPlatforms.value
  ;[arr[idx], arr[idx + 1]] = [arr[idx + 1], arr[idx]]
  commit()
}

function resetToDefault() {
  localPlatforms.value = DEFAULT_PLATFORM_META.map((p) => ({ ...p, matchers: [...p.matchers] }))
  commit()
}
</script>

<style lang="scss" scoped>
@use "../../styles/PlatformSection.scss";
</style>
