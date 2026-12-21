<!-- 扫描导入 Git 项目弹窗（自行调用目录选择器；支持多个可选扫描目录） -->
<template>
  <div
    ref="rootRef"
    tabindex="-1"
    class="gp-mask"
    @keydown.escape="$emit('close')"
    @click.self="$emit('close')"
  >
    <div class="gp-dialog gp-dialog--scan">
      <!-- 弹窗头部 -->
      <div class="gp-dialog-header">
        <!-- 弹窗标题："导入" -->
        <span class="gp-dialog-title">{{ i18n.importProject }}</span>
        <button
          class="vp-btn vp-btn--ghost vp-btn--sm"
          @click="$emit('close')"
        >
          <Icon icon="mdi:close" height="12" />
        </button>
      </div>
      <div class="gp-dialog-body">
        <!-- 扫描目录输入行：可添加多个可选目录，空行在扫描时忽略 -->
        <div class="gp-form-group">
          <!-- 标签："扫描目录" -->
          <label class="gp-label">
            {{ i18n.scanDir }}
            <span class="gp-label-hint">{{ i18n.scanDirMultiHint }}</span>
          </label>
          <div class="gp-edit-paths">
            <div
              v-for="(dir, idx) in scanDirs"
              :key="idx"
              class="gp-edit-path-row"
            >
              <!-- 占位符："选择要递归扫描的目录..."；内容由父级 v-model 提供（上次扫描目录持久化预填） -->
              <Input
                :model-value="dir"
                size="xsmall"
                :placeholder="i18n.scanDirPlaceholder"
                @update:model-value="(value) => setScanDirAt(idx, value)"
                @keydown="$event.key === 'Enter' && $emit('startScan', scanDirs)"
              />
              <button
                class="vp-btn vp-btn--ghost vp-btn--sm"
                :title="i18n.selectDir"
                :aria-label="i18n.selectDir"
                @click="pickScanDir(idx)"
              >
                <Icon icon="mdi:folder-open" height="12" />
              </button>
              <button
                v-if="scanDirs.length > 1"
                class="vp-btn vp-btn--ghost vp-btn--sm"
                :title="i18n.removePath"
                :aria-label="i18n.removePath"
                @click="removeScanDir(idx)"
              >
                <Icon icon="mdi:delete-outline" height="12" />
              </button>
            </div>
            <!-- 按钮："添加路径"（新增的空白行可留空，扫描时自动忽略） -->
            <button
              class="vp-btn vp-btn--ghost vp-btn--xs gp-add-path-btn"
              @click="addScanDir"
            >
              <Icon icon="mdi:plus" height="10" />
              <span>{{ i18n.addLocalPath }}</span>
            </button>
          </div>
        </div>
        <div class="gp-scan-action-row">
          <!-- 按钮："扫描中..." / "开始扫描" -->
          <button
            class="vp-btn vp-btn--primary"
            :disabled="scanning || !hasScanDir"
            @click="$emit('startScan', scanDirs)"
          >
            <Icon
              v-if="scanning"
              icon="mdi:loading"
              class="gp-spin"
              height="12"
            />
            <Icon
              v-else
              icon="mdi:magnify"
              height="12"
            />
            <span>{{ scanning ? i18n.scanning : i18n.startScan }}</span>
          </button>
        </div>
        <!-- 扫描结果列表 -->
        <div
          v-if="results.length > 0"
          class="gp-scan-results"
        >
          <div class="gp-scan-results-header">
            <!-- 标题："扫描结果 (N)" -->
            <span class="gp-scan-count">{{ i18n.scanResults }} ({{ results.length }})</span>
            <!-- 按钮："全选" -->
            <button
              class="vp-btn vp-btn--ghost vp-btn--sm gp-scan-select-all"
              @click="$emit('toggleSelectAll')"
            >
              {{ i18n.selectAll }}
            </button>
          </div>
          <div
            v-for="repo in results"
            :key="repo.path"
            class="gp-scan-item"
          >
            <label
              class="gp-scan-item-row"
              :class="{ 'gp-scan-imported': repo.alreadyImported }"
            >
              <input
                type="checkbox"
                :checked="selection[repo.path] || false"
                :disabled="repo.alreadyImported"
                @change="$emit('toggleItem', repo.path)"
              />
              <div class="gp-scan-item-info">
                <span class="gp-scan-item-name">{{ repo.name }}</span>
                <span class="gp-scan-item-path">{{ repo.path }}</span>
              </div>
              <!-- 徽章："已导入" -->
              <span
                v-if="repo.alreadyImported"
                class="gp-scan-badge"
              >{{ i18n.imported }}</span>
            </label>
          </div>
        </div>
        <!-- 空结果提示："未找到 Git 仓库" -->
        <EmptyState
          v-else-if="!scanning && hasScanDir && results.length === 0"
          icon="mdi:folder-search-outline"
          :text="i18n.noScanResults"
          icon-size="36"
        />
        <!-- 错误信息 -->
        <div
          v-if="error"
          class="gp-error"
        >
          {{ error }}
        </div>
      </div>
      <!-- 底部操作栏 -->
      <div class="gp-dialog-footer">
        <!-- 按钮："取消" -->
        <button
          class="vp-btn vp-btn--ghost"
          @click="$emit('close')"
        >
          {{ i18n.cancel }}
        </button>
        <!-- 按钮："导入选中 (N)" -->
        <button
          class="vp-btn vp-btn--primary"
          :disabled="selectedCount === 0"
          @click="$emit('importSelected')"
        >
          {{ `${i18n.importSelected} (${selectedCount})` }}
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { Icon } from "@iconify/vue"
import { computed } from "vue"
import EmptyState from "./EmptyState.vue"
import Input from "@/components/Input.vue"
import { pickDirectory } from "@/utils/electronDialog"
import { useDialogKeyboard } from "../../composables/useDialogKeyboard"

const props = defineProps<{
  i18n: Record<string, any>
  scanning: boolean
  error: string
  results: { path: string, name: string, alreadyImported?: boolean }[]
  selection: Record<string, boolean>
}>()

const emit = defineEmits<{
  "close": []
  "startScan": [dirs: string[]]
  "toggleSelectAll": []
  "toggleItem": [path: string]
  "importSelected": []
}>()

/** 扫描目录列表：父级持有（持久化预填 + 扫描成功回写），本组件仅双向绑定 */
const scanDirs = defineModel<string[]>("scanDirs", { required: true })

// 弹窗打开时自动聚焦遮罩，使 Esc 关闭生效
// ⚠️ `rootRef` 必须保留为本地绑定：模板 `ref="rootRef"` 依赖它把根节点交给 composable 聚焦。
// TS 看不到「模板里的使用」，故以 void 显式消费，避免 noUnusedLocals 误判（下同各弹窗）。
const { rootRef } = useDialogKeyboard()
void rootRef

/** 至少有非空路径才允许扫描；空行只是尚未填写的可选行 */
const hasScanDir = computed(() => scanDirs.value.some((dir) => dir.trim().length > 0))

/** 更新指定行的路径（Input 的 modelValue 可能是 number/null，这里统一成字符串） */
function setScanDirAt(idx: number, value: string | number | null): void {
  const next = [...scanDirs.value]
  next[idx] = value === null || value === undefined ? "" : String(value)
  scanDirs.value = next
}

/** 新增一行空路径（可选，留空扫描时忽略） */
function addScanDir() {
  scanDirs.value = [...scanDirs.value, ""]
}

/** 移除指定路径行（至少保留一行输入） */
function removeScanDir(idx: number) {
  if (scanDirs.value.length <= 1) return
  scanDirs.value = scanDirs.value.filter((_, i) => i !== idx)
}

// 目录选择器直接写入对应扫描目录行（经 v-model 回传父级，下次扫描成功后一并持久化）
async function pickScanDir(idx: number) {
  const dir = await pickDirectory(props.i18n.selectScanDirTitle)
  if (dir) setScanDirAt(idx, dir)
}

const selectedCount = computed(() =>
  Object.values(props.selection).filter(Boolean).length,
)
</script>
