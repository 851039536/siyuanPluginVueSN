import type { BackupProgress } from "../modules/BackupManager"
import type {
  S3Config,
  S3FileInfo,
} from "../types"
import type { S3TestTexts } from "@/utils/s3/s3Client"
/**
 * S3 备份功能的共享状态与操作逻辑
 *
 * 提供响应式的 S3 配置、备份状态、备份列表等状态，
 * 以及连接测试、备份、恢复、列举、删除等操作方法。
 * 仅被 useBackupOrchestrator 组合使用（S3ConfigForm 通过 props 接收 testConnection）。
 */
import {
  computed,
  ref,
} from "vue"
import { summarizeS3ErrorText } from "@/utils/s3/errorText"
import {
  composeS3TestMessage,
  S3Client,
} from "@/utils/s3/s3Client"
import { uploadFileSmart as uploadFileSmartShared } from "@/utils/s3/s3Multipart"
import { getErrorMessage } from "@/utils/stringUtils"
import { DEFAULT_S3_CONFIG } from "../types"
import { buildS3Key } from "../utils"

/**
 * 历史遗留：旧版本「增量备份」写入桶中的子目录名。
 * 功能已移除，但云端旧对象仍在，列举时必须过滤，避免污染备份列表与去重集合。
 */
const LEGACY_INCREMENTAL_SUBDIR = "incremental"

export function useS3Backup(options: {
  i18n: Record<string, string>
  getSubPrefix: () => string
  /** 云端连接/操作失败：把短摘要交给面板统一提示（不写控制台） */
  onConnectionError?: (detail: string) => void
  /** 云端列表拉取成功：清空面板提示 */
  onConnectionRestored?: () => void
}) {
  const {
    i18n,
    getSubPrefix,
    onConnectionError,
    onConnectionRestored,
  } = options
  // ========== 状态 ==========

  const s3Config = ref<S3Config>({ ...DEFAULT_S3_CONFIG })
  const isConfigured = ref(false)
  const isBackingUp = ref(false)
  const isLoading = ref(false)

  const backupProgress = ref<BackupProgress>({
    phase: "scanning",
    currentFile: "",
    filesProcessed: 0,
    totalFiles: 0,
    percent: 0,
  })

  const backupList = ref<S3FileInfo[]>([])

  let s3Client: S3Client | null = null

  // ========== 计算属性 ==========

  // 阶段标签：i18n 键与 BackupProgress.phase 同名（scanning/packing/compressing/saving/uploading），缺失时回退 phase 原值
  const phaseLabel = computed(() => {
    return i18n[backupProgress.value.phase] || backupProgress.value.phase
  })

  // ========== 方法 ==========

  /** 连接测试文案模板（用本功能 i18n 填充共享层的结果码） */
  function testTexts(): S3TestTexts {
    return {
      connected: i18n.s3TestConnected,
      connectedViaList: i18n.s3TestConnectedViaList,
      authFailed: i18n.s3TestAuthFailed,
      bucketMissing: i18n.s3TestBucketMissing,
      httpFailed: i18n.s3TestHttpFailed,
      exception: i18n.s3TestException,
    }
  }

  /** 初始化或更新 S3 客户端 */
  function initClient(config?: S3Config): S3Client {
    const cfg = config || s3Config.value
    s3Client = new S3Client(cfg)
    return s3Client
  }

  /** 获取已初始化的 S3 客户端，未初始化时抛错（文案进入 UI 错误提示） */
  function requireClient(): S3Client {
    if (!s3Client) {
      throw new Error(i18n.clientNotInitialized)
    }
    return s3Client
  }

  /** 测试 S3 连接（使用临时客户端，不影响已应用配置的共享客户端） */
  async function testConnection(config?: S3Config): Promise<{ success: boolean, message: string }> {
    const cfg = config || s3Config.value

    try {
      const client = new S3Client(cfg)
      // 共享层只返回结果码，展示文案在此按本功能 i18n 组装（避免英文界面混入中文）
      const result = await client.testConnection()
      return {
        success: result.success,
        message: composeS3TestMessage(result, testTexts()),
      }
    } catch (err: unknown) {
      return {
        success: false,
        message: `${i18n.testException}: ${getErrorMessage(err)}`,
      }
    }
  }

  /** 保存并应用 S3 配置（表单保存场景，配置已校验） */
  function applyConfig(config: S3Config): void {
    s3Config.value = { ...config }
    // 与 loadConfig 同口径：仅 endpoint 非空才算已配置，避免空配置下 canBackup 误判可上传
    isConfigured.value = Boolean(config.endpoint)
    initClient(config)
  }

  /** 加载已保存的配置：endpoint 有效时应用并启用客户端，否则仅回填表单草稿 */
  function loadConfig(config: S3Config): void {
    if (!config) {
      return
    }
    if (config.endpoint) {
      applyConfig(config)
    } else {
      s3Config.value = { ...config }
    }
  }

  /** 选中的共享档案已不存在：停用客户端，绝不能让旧连接继续运行 */
  function clearConfig(): void {
    s3Config.value = { ...DEFAULT_S3_CONFIG }
    isConfigured.value = false
    s3Client = null
  }

  /** 下载 S3 备份文件（onProgress 上报已接收/总字节，供进度条使用） */
  async function downloadBackup(
    s3Key: string,
    localPath: string,
    onProgress?: (received: number, total: number) => void,
  ): Promise<void> {
    const client = requireClient()
    await client.download(s3Key, localPath, onProgress)
  }

  /** 大文件感知上传（磁盘文件路径版）：>100MB 自动 Multipart 分片，存储端不支持时降级单 PUT；onProgress 按文件总字节上报 */
  async function uploadFileSmart(filePath: string, key: string, onProgress?: (sent: number, total: number) => void): Promise<void> {
    const client = requireClient()
    // 重试收敛到共享层：小文件单 PUT、Multipart 按片重试，外层不再整文件重传
    await uploadFileSmartShared(client, filePath, key, onProgress, { retry: true })
  }

  /** 删除 S3 对象；syncList 为 true 时同步从 backupList 移除（云端列表删除场景） */
  async function deleteObject(key: string, syncList = false): Promise<void> {
    const client = requireClient()
    await client.delete(key)
    if (syncList) {
      backupList.value = backupList.value.filter((f) => f.key !== key)
    }
  }

  /** 获取 S3 列举前缀（限定当前工作区子路径 {prefix}/{sub}/，消除 listBackups/listExistingKeys 重复构造） */
  function getListPrefix(): string {
    return buildS3Key(s3Config.value.prefix, getSubPrefix(), "")
  }

  /** 从 S3 拉取文件列表（消除 listBackups/listExistingKeys 重复的 list 调用和 backupList 赋值） */
  async function fetchBackupList(): Promise<S3FileInfo[]> {
    const client = requireClient()
    const fullPrefix = getListPrefix()
    const all = await client.list(fullPrefix, { failOnIncomplete: true })
    // 防御性过滤：仅保留当前工作区子路径 {prefix}/{sub}/ 下的对象，防止 S3 服务端
    // 对子前缀匹配不严导致其他工作区/无关文件夹的内容混入列表；
    // 同时过滤旧版增量备份的小文件与清单（避免污染云端备份列表与去重集合）、
    // 文件夹占位对象（0 字节，如 S3 Browser 的 ThisIsAnEmptyFolderInTheS3Bucket）与目录标记键（以 / 结尾）
    const files = all.filter((f) =>
      f.key.startsWith(fullPrefix)
      && !f.key.includes(`/${LEGACY_INCREMENTAL_SUBDIR}/`)
      && !f.key.endsWith("/")
      && f.size > 0,
    )
    backupList.value = files
    return files
  }

  /** 列举 S3 备份文件（失败不抛异常，返回空数组；供 UI 刷新列表使用） */
  async function listBackups(): Promise<S3FileInfo[]> {
    isLoading.value = true
    try {
      const files = await fetchBackupList()
      onConnectionRestored?.()
      return files
    } catch (err: unknown) {
      onConnectionError?.(summarizeS3ErrorText(getErrorMessage(err)) || "unknown")
      backupList.value = []
      return []
    } finally {
      isLoading.value = false
    }
  }

  /**
   * 列举 S3 备份文件（严格版：失败抛出）。
   * 供只读对比使用：必须区分「云端确实没有备份」与「列表读取失败」，不能复用吞错的 listBackups。
   */
  async function listBackupsStrict(): Promise<S3FileInfo[]> {
    isLoading.value = true
    try {
      const files = await fetchBackupList()
      onConnectionRestored?.()
      return files
    } catch (err: unknown) {
      onConnectionError?.(summarizeS3ErrorText(getErrorMessage(err)) || "unknown")
      throw err
    } finally {
      isLoading.value = false
    }
  }

  /** 获取 S3 已有 Key 集合（失败抛异常，供去重判断使用） */
  async function listExistingKeys(): Promise<Set<string>> {
    const files = await fetchBackupList()
    return new Set(files.map((f) => f.key))
  }

  return {
    // 状态
    s3Config,
    isConfigured,
    isBackingUp,
    isLoading,
    backupProgress,
    backupList,
    // 计算属性
    phaseLabel,
    // 方法
    testConnection,
    applyConfig,
    getListPrefix,
    uploadFileSmart,
    deleteObject,
    listBackups,
    listBackupsStrict,
    listExistingKeys,
    downloadBackup,
    loadConfig,
    clearConfig,
  }
}
