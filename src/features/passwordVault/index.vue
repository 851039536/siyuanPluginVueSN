<!-- 密码箱主弹窗 — 登录/主列表容器 + 编排各子弹窗（表单/类别/改密/备份还原） -->
<template>
  <Teleport to="body">
    <Transition name="fade">
      <div
        v-if="visible"
        class="password-vault-overlay"
        @click.self="closeDialog"
      >
        <Transition name="scale">
          <div
            v-if="visible"
            class="password-vault-dialog"
            :class="{ 'is-login': !isLoggedIn }"
          >
            <!-- 登录界面 -->
            <PasswordVaultLogin
              v-if="!isLoggedIn"
              :is-first-time="isFirstTime"
              :password-hint="passwordHint"
              :login-error="loginError"
              @login="handleLogin"
              @close="closeDialog"
              @forgot-password="showForgotPasswordOptions"
              @restore="showBackupPanel = true"
            />

            <!-- 主界面 -->
            <div
              v-else
              class="main-container"
            >
              <div class="dialog-header">
                <div class="header-title">
                  <IconWrapper
                    name="settings"
                    :size="22"
                  />
                  <h2>密码箱</h2>
                  <span class="entry-count">{{ filteredEntries.length }}/{{ entries.length }}条</span>
                </div>
                <div class="header-actions">
                  <Button
                    icon="cloudUpload"
                    variant="ghost"
                    size="xsmall"
                    title="备份与还原"
                    @click="showBackupPanel = true"
                  />
                  <Button
                    class="close-btn"
                    icon="close"
                    variant="ghost"
                    size="xsmall"
                    @click="closeDialog"
                  />
                </div>
              </div>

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

              <div class="dialog-footer">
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
            </div>

            <!-- 存储路径（底部栏） -->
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
        </Transition>
      </div>
    </Transition>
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
</template>

<script setup lang="ts">
import type { PasswordEntry } from "./types"
import type { PendingEntryData } from "./utils/parser"
import { showMessage } from "siyuan"
import {
  computed,
  onMounted,
  onUnmounted,
  ref,
  watch,
} from "vue"
import Button from "@/components/Button.vue"
import ConfirmDialog from "@/components/ConfirmDialog.vue"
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

// 键盘事件：Esc 关闭最上层弹窗
const handleKeyDown = (event: KeyboardEvent) => {
  if (!props.visible) return
  if (event.key !== "Escape") return
  // 备份面板（共享 Dialog）自行处理 Esc，避免连带关掉主弹窗
  if (showBackupPanel.value) return

  if (showCategoryManager.value) {
    showCategoryManager.value = false
  } else if (showChangePasswordModal.value) {
    showChangePasswordModal.value = false
  } else if (showAddModal.value) {
    closeAddModal()
  } else {
    closeDialog()
  }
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

onMounted(() => {
  document.addEventListener("keydown", handleKeyDown)
})

onUnmounted(() => {
  document.removeEventListener("keydown", handleKeyDown)
})
</script>

<style lang="scss" scoped>
@use './styles/index.scss';
</style>
