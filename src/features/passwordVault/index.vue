<!-- 密码箱主弹窗 — 登录/主列表容器 + 编排各子弹窗（表单/类别/改密/备份还原） -->
<template>
  <Teleport to="body">
    <Dialog
      class="password-vault-dialog vault-main"
      :class="{ 'is-login': !isLoggedIn }"
      :visible="visible"
      size="large"
      :show-header="isLoggedIn"
      :aria-label="isLoggedIn ? undefined : '密码箱'"
      :close-on-escape="!hasOpenSubmodal"
      dismissable-mask
      @update:visible="handleDialogVisible"
    >
      <!-- 标题栏：图标 + 标题 + 条目计数；备份操作放动作区，关闭由共享 Dialog 最后渲染 -->
      <template #header="{ headerId }">
        <DialogHeading
          title="密码箱"
          :title-id="headerId"
          :context="`${filteredEntries.length}/${entries.length}条`"
        >
          <template #icon>
            <Icon
              icon="mdi:shield-lock-outline"
              height="16"
            />
          </template>
        </DialogHeading>
      </template>
      <template #header-actions>
        <Button
          icon="cloudUpload"
          variant="ghost"
          size="xsmall"
          title="备份与还原"
          aria-label="备份与还原"
          @click="showBackupPanel = true"
        />
      </template>

      <!-- 登录界面 -->
      <div
        v-if="!isLoggedIn"
        class="vault-login"
      >
        <PasswordVaultLogin
          :is-first-time="isFirstTime"
          :password-hint="passwordHint"
          :login-error="loginError"
          @login="handleLogin"
          @close="closeDialog"
          @forgot-password="showForgotPasswordOptions"
          @restore="showBackupPanel = true"
        />
      </div>

      <!-- 主界面 -->
      <div
        v-else
        class="main-container"
      >
        <div class="dialog-body">
          <!-- 分类筛选器 -->
          <div class="category-filter">
            <div class="category-chips">
              <button
                v-for="cat in [{
                  id: 'all',
                  name: '全部',
                  color: '#b0aea5',
                }, ...categories]"
                :key="cat.id"
                class="category-chip"
                :class="{ active: selectedCategory === cat.id }"
                :style="{ '--cat-color': cat.color }"
                @click="selectedCategory = cat.id"
              >
                <span
                  class="chip-dot"
                  :style="{ backgroundColor: cat.color }"
                ></span>
                {{ cat.name }}
              </button>
            </div>
            <Button
              class="manage-categories-btn"
              icon="settings"
              variant="ghost"
              size="xsmall"
              title="管理类别"
              aria-label="管理类别"
              @click="showCategoryManager = true"
            />
          </div>

          <div class="entries-controls">
            <IconWrapper
              name="search"
              :size="16"
              class="search-icon"
            />
            <Input
              v-model="searchQuery"
              type="text"
              placeholder="搜索名称、账号或描述..."
              size="xsmall"
            />
            <Button
              icon="add"
              variant="primary"
              size="xsmall"
              title="添加密码"
              aria-label="添加密码"
              @click="openAddModal"
            />
          </div>

          <div
            v-if="undecryptableCount > 0"
            class="vault-warning"
          >
            有 {{ undecryptableCount }} 条数据无法解密（可能已损坏），已跳过；请从备份还原或检查数据文件。
          </div>

          <div class="entries-grid">
            <EntryCard
              v-for="entry in filteredEntries"
              :key="entry.id"
              :entry="entry"
              @edit="editEntry"
              @delete="deleteEntry"
            />

            <div
              v-if="filteredEntries.length === 0"
              class="no-entries"
            >
              {{ searchQuery ? '未找到匹配的条目' : '暂无密码条目，点击添加' }}
            </div>
          </div>
        </div>
      </div>

      <!-- 页脚：修改主密码 + 数据文件存储路径 -->
      <template #footer>
        <div class="vault-footer">
          <div
            v-if="isLoggedIn"
            class="dialog-footer"
          >
            <Button
              variant="ghost"
              size="xsmall"
              @click="showChangePasswordModal = true"
            >
              <IconWrapper
                name="pageLock"
                :size="14"
              />
              修改密码
            </Button>
          </div>

          <div
            v-if="storagePath"
            class="storage-footer"
            title="点击复制存储路径"
            @click="copyStoragePath"
          >
            <span class="storage-footer-label">数据文件:</span>
            <span class="storage-footer-path">{{ storagePath }}</span>
          </div>
        </div>
      </template>
    </Dialog>
  </Teleport>

  <!-- 添加/编辑条目弹窗 -->
  <EntryFormModal
    v-if="showAddModal"
    :visible="showAddModal"
    :editing-entry="editingEntry"
    :prefill="prefillData"
    @saved="closeAddModal"
    @close="closeAddModal"
  />

  <!-- 类别管理弹窗 -->
  <CategoryManagerModal
    v-if="showCategoryManager"
    :visible="showCategoryManager"
    @deleted="onCategoryDeleted"
    @close="showCategoryManager = false"
  />

  <!-- 修改主密码弹窗 -->
  <ChangePasswordModal
    v-if="showChangePasswordModal"
    :visible="showChangePasswordModal"
    @close="showChangePasswordModal = false"
  />

  <!-- 备份 / 还原 / 设置 -->
  <VaultBackupModal
    :visible="showBackupPanel"
    @close="showBackupPanel = false"
  />

  <!-- 删除条目二次确认（替代 window.confirm） -->
  <Teleport to="body">
    <ConfirmDialog
      :visible="deleteTargetId !== null"
      header="删除密码条目"
      :message="deleteConfirmMessage"
      accept-label="删除"
      reject-label="取消"
      accept-severity="danger"
      @confirm="confirmDeleteEntry"
      @cancel="deleteTargetId = null"
    />
  </Teleport>
</template>

<script setup lang="ts">
import type { PasswordEntry } from "./types"
import type { PendingEntryData } from "./utils/parser"
import { Icon } from "@iconify/vue"
import { showMessage } from "siyuan"
import {
  computed,
  ref,
  watch,
} from "vue"
import Button from "@/components/Button.vue"
import ConfirmDialog from "@/components/ConfirmDialog.vue"
import Dialog from "@/components/Dialog.vue"
import DialogHeading from "@/components/DialogHeading.vue"
import IconWrapper from "@/components/IconWrapper.vue"
import Input from "@/components/Input.vue"
import { usePlugin } from "@/main"
import { copyToClipboard as copyToClipboardUtil } from "@/utils/domUtils"
import CategoryManagerModal from "./components/CategoryManagerModal.vue"
import ChangePasswordModal from "./components/ChangePasswordModal.vue"
import EntryCard from "./components/EntryCard.vue"
import EntryFormModal from "./components/EntryFormModal.vue"
import PasswordVaultLogin from "./components/PasswordVaultLogin.vue"
import VaultBackupModal from "./components/VaultBackupModal.vue"
import { usePasswordVaultAuth } from "./composables/usePasswordVaultAuth"
import { lockVault, usePasswordVaultData } from "./composables/usePasswordVaultData"
import { getVaultBackupManager } from "./modules/vaultBackup/manager"
import { pendingEntryData } from "./index"

interface Props {
  visible: boolean
}

const props = defineProps<Props>()

const emit = defineEmits<{
  (e: "update:visible", value: boolean): void
  (e: "close"): void
}>()

const plugin = usePlugin()

// 共享状态与逻辑（数据层首次调用初始化 Storage，认证层复用同一状态）
const {
  isLoggedIn,
  entries,
  categories,
  storagePath,
  isEntryDuplicate,
  removeEntry,
  undecryptableCount,
  securitySettings,
} = usePasswordVaultData(plugin)
const {
  isFirstTime,
  passwordHint,
  loadVaultMeta,
  login,
} = usePasswordVaultAuth()

// 视图状态
const loginError = ref("")
const searchQuery = ref("")
const selectedCategory = ref<string>("all")

// 弹窗开关
const showAddModal = ref(false)
const showCategoryManager = ref(false)
const showChangePasswordModal = ref(false)
const showBackupPanel = ref(false)

// 删除确认（替代 window.confirm）
const deleteTargetId = ref<string | null>(null)
const deleteConfirmMessage = computed(() => {
  const name = entries.value.find((entry) => entry.id === deleteTargetId.value)?.name ?? ""
  return `确定要删除密码条目「${name}」吗？此操作不可恢复。`
})

// 添加/编辑弹窗上下文
const editingEntry = ref<PasswordEntry | null>(null)
const prefillData = ref<PendingEntryData | null>(null)

/**
 * 是否有子弹窗 / 确认框正在主弹窗之上：
 * 主弹窗此时关闭自身 Esc 处理，避免一次 Esc 连带关掉子弹窗（各子弹窗走自身共享 Dialog 的 Esc）。
 */
const hasOpenSubmodal = computed(() =>
  showBackupPanel.value
  || showCategoryManager.value
  || showChangePasswordModal.value
  || showAddModal.value
  || deleteTargetId.value !== null,
)

// 过滤条目
const filteredEntries = computed(() => {
  const allEntries = entries.value
  const category = selectedCategory.value
  const query = searchQuery.value

  if (category === "all" && !query) {
    return allEntries
  }

  let result = allEntries
  if (category !== "all") {
    result = result.filter((entry) => entry.category === category)
  }
  if (query) {
    const lowerQuery = query.toLowerCase()
    result = result.filter(
      (entry) =>
        entry.name.toLowerCase().includes(lowerQuery)
        || entry.account.toLowerCase().includes(lowerQuery)
        || entry.description.toLowerCase().includes(lowerQuery),
    )
  }
  return result
})

// 登录
async function handleLogin(inputPassword: string, hint?: string) {
  loginError.value = await login(inputPassword, hint)
  if (isLoggedIn.value) {
    // 解锁后重新开始空闲计时
    getVaultBackupManager()?.touch()
  }
}

// 忘记密码 → 显示提示
function showForgotPasswordOptions() {
  if (passwordHint.value) {
    showMessage(`密码提示：${passwordHint.value}`, 5000, "info")
  } else {
    showMessage(
      "未设置密码提示。如需重置，请联系开发者或查看插件数据目录手动删除数据",
      5000,
      "info",
    )
  }
}

// 添加/编辑
const openAddModal = () => {
  editingEntry.value = null
  prefillData.value = null
  showAddModal.value = true
}

const editEntry = (entry: PasswordEntry) => {
  editingEntry.value = entry
  prefillData.value = null
  showAddModal.value = true
}

const closeAddModal = () => {
  showAddModal.value = false
  editingEntry.value = null
  prefillData.value = null
}

// 删除条目（先确认）
function deleteEntry(id: string) {
  deleteTargetId.value = id
}

async function confirmDeleteEntry() {
  const id = deleteTargetId.value
  deleteTargetId.value = null
  if (!id) return
  await removeEntry(id)
  showMessage("密码条目已删除", 2000, "info")
}

// 类别删除后：若当前筛选被删除则回退到全部
function onCategoryDeleted(categoryId: string) {
  if (selectedCategory.value === categoryId) {
    selectedCategory.value = "all"
  }
}

// 复制存储路径
const copyStoragePath = async () => {
  if (!storagePath.value) return
  const ok = await copyToClipboardUtil(storagePath.value)
  showMessage(ok ? "路径已复制" : "复制失败", 2000, ok ? "info" : "error")
}

// 关闭主弹窗（保持登录状态）
const closeDialog = () => {
  loginError.value = ""
  // 「关闭即锁定」由设置控制（默认关闭，避免每次复制都要重输主密码）
  if (securitySettings.value.lockOnClose) {
    lockVault()
  }
  emit("update:visible", false)
  emit("close")
}

/** 共享 Dialog 的关闭请求（关闭按钮 / Esc / 遮罩）统一走 closeDialog */
function handleDialogVisible(value: boolean) {
  if (!value) closeDialog()
}

// 打开弹窗时加载验证信息
watch(
  () => props.visible,
  async (newVal) => {
    if (newVal) await loadVaultMeta()
  },
)

// 预填：去重命中则搜索定位，否则打开添加表单
function prefillFromPending(data: PendingEntryData) {
  if (isEntryDuplicate(data)) {
    searchQuery.value = ""
    selectedCategory.value = "all"
    setTimeout(() => {
      searchQuery.value = data.name
    }, 50)
    showMessage(`「${data.name}」已存在，已定位到该条目`, 2000, "info")
    pendingEntryData.value = null
    return
  }
  editingEntry.value = null
  prefillData.value = data
  showAddModal.value = true
  pendingEntryData.value = null
}

// 监听外部预填数据（登录后才处理）
watch(pendingEntryData, (data) => {
  if (data && isLoggedIn.value) prefillFromPending(data)
}, { immediate: true })

// 登录完成后检测待处理的预填数据
watch(isLoggedIn, (loggedIn) => {
  if (loggedIn && pendingEntryData.value) prefillFromPending(pendingEntryData.value)
}, { immediate: true })
</script>

<style lang="scss" scoped>
@use './styles/index.scss';
</style>
