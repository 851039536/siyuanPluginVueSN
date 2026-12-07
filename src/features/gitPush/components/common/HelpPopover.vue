<!-- 弹窗帮助入口：帮助按钮 + 说明弹层（编辑项目等表单弹窗共用） -->
<template>
  <div
    ref="rootEl"
    class="gp-help-wrap"
  >
    <button
      class="vp-btn vp-btn--ghost vp-btn--xs gp-help-btn"
      :title="triggerTitle || i18n.help"
      :aria-label="triggerTitle || i18n.help"
      @click="showHelp = !showHelp"
    >
      <Icon
        icon="mdi:help-circle-outline"
        height="10"
      />
    </button>
    <!-- 帮助说明弹层 -->
    <div
      v-if="showHelp"
      class="gp-help-popover"
      :class="{
        'gp-help-popover--down': placement === 'down',
        'gp-help-popover--right': align === 'right',
      }"
      @click.stop
    >
      <div class="gp-help-header">
        <Icon
          icon="mdi:information-outline"
          height="12"
        />
        <!-- 弹层标题（缺省："帮助说明"） -->
        <span>{{ title || i18n.help }}</span>
        <button
          class="vp-btn vp-btn--ghost vp-btn--xs gp-help-close"
          @click="showHelp = false"
        >
          <Icon
            icon="mdi:close"
            height="10"
          />
        </button>
      </div>
      <div class="gp-help-body">
        <div
          v-for="(item, i) in resolvedItems"
          :key="i"
          class="gp-help-item"
        >
          <Icon
            :icon="item.icon"
            height="12"
            class="gp-help-item-icon"
          />
          <!-- 帮助条目正文（默认四条表单说明；调用方可传 items 覆盖） -->
          <p>{{ item.text }}</p>
        </div>
      </div>
      <div class="gp-help-footer">
        <!-- 按钮："知道了" -->
        <button
          class="vp-btn vp-btn--primary vp-btn--xs"
          @click="showHelp = false"
        >
          {{ i18n.gotIt }}
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
// 帮助弹层：条目文案来自 i18n 分片 gitPush.json 的 help* 键
import { Icon } from "@iconify/vue"
import { computed, onUnmounted, ref, watch } from "vue"

/** 帮助条目（图标 + 正文，正文由调用方传入已渲染文案） */
export interface HelpPopoverItem {
  icon: string
  text: string
}

const props = withDefaults(defineProps<{
  i18n: Record<string, any>
  /** 弹层标题（缺省取 i18n.help「帮助说明」） */
  title?: string
  /** 条目列表（缺省为编辑项目表单的四条说明；传入则覆盖） */
  items?: HelpPopoverItem[]
  /** 弹层展开方向：up = 向上（表单底部入口默认），down = 向下（列表顶部入口用） */
  placement?: "up" | "down"
  /** 弹层水平对齐：left 从左缘展开；right 贴右缘展开（右侧工具条入口用） */
  align?: "left" | "right"
  /** 触发按钮的 title/aria（缺省取 i18n.help「帮助说明」） */
  triggerTitle?: string
}>(), {
  placement: "up",
  align: "left",
})

const showHelp = ref(false)
const rootEl = ref<HTMLElement | null>(null)

/** 打开时点击外部关闭（capture 监听，避免被弹层内部 stopPropagation 影响） */
function onDocMouseDown(e: MouseEvent) {
  if (rootEl.value && !rootEl.value.contains(e.target as Node)) {
    showHelp.value = false
  }
}

watch(showHelp, (open) => {
  if (open) {
    document.addEventListener("mousedown", onDocMouseDown, true)
  } else {
    document.removeEventListener("mousedown", onDocMouseDown, true)
  }
})

onUnmounted(() => {
  document.removeEventListener("mousedown", onDocMouseDown, true)
})

/** 默认条目（编辑项目表单）；调用方传 items 时用调用方的 */
const resolvedItems = computed<HelpPopoverItem[]>(() => props.items ?? [
  { icon: "mdi:folder-outline", text: props.i18n.helpLocalPaths },
  { icon: "mdi:link-variant", text: props.i18n.helpRepoLinks },
  { icon: "mdi:source-repository", text: props.i18n.helpGitRemotes },
  { icon: "mdi:database-outline", text: props.i18n.helpPersistence },
])
</script>
