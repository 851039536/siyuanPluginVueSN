/**
 * 数据快照模块 composable：本地/云端快照的 CRUD 操作与状态栏任务集成
 */
import type { Plugin } from "siyuan"
import type {
  CloudSnapshotTag,
  SnapshotInfo,
  SnapshotOperationState,
  SnapshotView,
} from "../types"
import {
  computed,
  onMounted,
  reactive,
  ref,
} from "vue"
import {
  createSnapshot,
  downloadCloudSnapshot,
  getCloudRepoTagSnapshots,
  getRepoSnapshots,
  importRepo,
  removeCloudRepoTag,
} from "@/api"
import { useStatusBarTask } from "@/features/statusBar/composables/useStatusBarTask"
import { getDataSnapshotI18n } from "../types/i18n"
import { getErrorMessage } from "@/utils/stringUtils"
import { runLoggedOperation } from "@/utils/operationLog"

export function useDataSnapshot(plugin: Plugin) {
  const snapshotTask = useStatusBarTask("dataSnapshot", "mdi:camera-marker")

  const i18n = computed(() => getDataSnapshotI18n(plugin))

  const currentView = ref<SnapshotView>("local")
  const snapshots = ref<SnapshotInfo[]>([])
  const cloudTags = ref<CloudSnapshotTag[]>([])
  const selectedSnapshot = ref<SnapshotInfo | null>(null)
  const memo = ref("")
  const loading = ref(false)
  const cloudLoading = ref(false)

  const op = reactive<SnapshotOperationState>({
    creating: false,
    restoring: null,
    downloading: null,
    removing: null,
  })

  async function loadLocalSnapshots() {
    loading.value = true
    try {
      snapshots.value = await getRepoSnapshots()
    } catch (e: unknown) {
      console.error("[dataSnapshot] loadLocalSnapshots error:", getErrorMessage(e))
      snapshots.value = []
    } finally {
      loading.value = false
    }
  }

  async function createSnapshotAction() {
    if (op.creating) return
    const memoText = memo.value.trim() || `${i18n.value.createSnapshot} ${new Date().toLocaleString()}`
    op.creating = true
    snapshotTask.progress({ label: i18n.value.createSnapshot })
    try {
      // 审计边界：快照创建成功后记一条，target 用内核返回的快照 ID（不记备注正文）
      await runLoggedOperation(
        {
          module: "dataSnapshot",
          action: "snapshot.create",
          title: i18n.value.createSnapshot,
        },
        () => createSnapshot(memoText),
        {
          classifyResult: id => ({ target: id }),
          classifyError: () => ({ error: i18n.value.createFailed }),
        },
      )
      memo.value = ""
      await loadLocalSnapshots()
      snapshotTask.complete(i18n.value.createSuccess)
    } catch {
      snapshotTask.fail(i18n.value.createFailed)
    } finally {
      op.creating = false
    }
  }

  function viewSnapshot(snap: SnapshotInfo) {
    selectedSnapshot.value = snap
    currentView.value = "detail"
  }

  async function restoreSnapshot(id: string) {
    if (op.restoring) return
    op.restoring = id
    snapshotTask.progress({ label: i18n.value.restoring })
    try {
      // 审计边界：确认后的本地快照恢复（覆盖当前数据）结束后记一条
      await runLoggedOperation(
        {
          module: "dataSnapshot",
          action: "snapshot.restore",
          title: i18n.value.restore,
          target: id,
        },
        () => importRepo(id),
        { classifyError: () => ({ error: i18n.value.restoreFailed }) },
      )
      snapshotTask.complete(i18n.value.restoreSuccess)
    } catch (e: unknown) {
      console.error("[dataSnapshot] restore error:", e)
      snapshotTask.fail(getErrorMessage(e) || i18n.value.restoreFailed)
    } finally {
      op.restoring = null
    }
  }

  async function loadCloudSnapshots() {
    cloudLoading.value = true
    try {
      cloudTags.value = await getCloudRepoTagSnapshots()
    } catch (e: unknown) {
      console.error("[dataSnapshot] loadCloudSnapshots error:", getErrorMessage(e))
      cloudTags.value = []
    } finally {
      cloudLoading.value = false
    }
  }

  async function downloadFromCloud(tag: string, id: string) {
    if (op.downloading) return
    op.downloading = id
    snapshotTask.progress({ label: i18n.value.downloading })
    try {
      // 审计边界：云端快照下载完成后记一条（目标为 云端标签/快照ID）
      // 注意：@/api 的 downloadCloudSnapshot 走容错请求封装，接口失败会返回 null 而不抛错，
      // 因此这里只能按「调用完成」记录 success（与面板既有成功提示口径一致）。
      await runLoggedOperation(
        {
          module: "dataSnapshot",
          action: "snapshot.download",
          title: i18n.value.download,
          target: `${tag}/${id}`,
        },
        () => downloadCloudSnapshot(tag, id),
        { classifyError: () => ({ error: i18n.value.downloadFailed }) },
      )
      await loadLocalSnapshots()
      snapshotTask.complete(i18n.value.downloadSuccess)
    } catch (e: unknown) {
      console.error("[dataSnapshot] download error:", e)
      snapshotTask.fail(getErrorMessage(e) || i18n.value.downloadFailed)
    } finally {
      op.downloading = null
    }
  }

  async function removeCloudTag(tag: string) {
    if (op.removing) return
    op.removing = tag
    snapshotTask.progress({ label: i18n.value.removeCloudTag })
    try {
      // 审计边界：确认后的云端快照删除结束后记一条（目标为云端标签）
      // 注意：同 downloadCloudSnapshot，底层 request 会吞掉接口错误并返回 null。
      await runLoggedOperation(
        {
          module: "dataSnapshot",
          action: "snapshot.removeCloudTag",
          title: i18n.value.removeCloudTag,
          target: tag,
        },
        () => removeCloudRepoTag(tag),
        { classifyError: () => ({ error: i18n.value.removeFailed }) },
      )
      await loadCloudSnapshots()
      snapshotTask.complete(i18n.value.removeSuccess)
    } catch (e: unknown) {
      console.error("[dataSnapshot] removeCloudTag error:", e)
      snapshotTask.fail(getErrorMessage(e) || i18n.value.removeFailed)
    } finally {
      op.removing = null
    }
  }

  function backToList() {
    currentView.value = "local"
    selectedSnapshot.value = null
  }

  function switchTab(tab: "local" | "cloud") {
    currentView.value = tab
    selectedSnapshot.value = null
    if (tab === "cloud" && cloudTags.value.length === 0) {
      loadCloudSnapshots()
    }
  }

  onMounted(() => {
    loadLocalSnapshots()
  })

  return {
    currentView,
    snapshots,
    cloudTags,
    selectedSnapshot,
    memo,
    loading,
    cloudLoading,
    op,
    i18n,
    loadLocalSnapshots,
    createSnapshotAction,
    viewSnapshot,
    restoreSnapshot,
    loadCloudSnapshots,
    downloadFromCloud,
    removeCloudTag,
    backToList,
    switchTab,
  }
}
