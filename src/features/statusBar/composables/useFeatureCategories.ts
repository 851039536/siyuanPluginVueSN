/**
 * 功能抽屉自定义分类：分类增删改、功能归属分配与持久化
 * 存储槽位见 types/storage.ts（StatusBarStorage.categories / featureCategory）
 *
 * 所有写操作串行执行；写盘失败时回滚内存状态，并通过 lastError 暴露 i18n 键。
 */
import type { Ref } from "vue"
import type { StatusBarCategory } from "../types/index"
import type {
  FeatureCategoryMap,
  StatusBarStorage,
} from "../types/storage"
import { type OperationLogSpec, reportOperation } from "@/utils/operationLog"
import { ref } from "vue"

/** 操作结果：空串表示成功；否则为 i18n 键（由调用方翻译，避免此处硬编码文案） */
export type CategoryActionError = "" | "categoryNameEmpty" | "categoryNameExists" | "saveFailed"

/** 重名/空名校验：返回错误 i18n 键，合法返回空串 */
function validateName(name: string, categories: StatusBarCategory[], excludeId?: string): CategoryActionError {
  const trimmed = name.trim()
  if (!trimmed) return "categoryNameEmpty"
  if (categories.some((c) => c.id !== excludeId && c.name === trimmed)) return "categoryNameExists"
  return ""
}

export function useFeatureCategories(
  storage: StatusBarStorage,
  i18n: Record<string, string> = {},
): FeatureCategoryManager {
  const categories = ref<StatusBarCategory[]>([])
  const assignment = ref<FeatureCategoryMap>({})
  /** 最近一次写盘失败（i18n 键）；下次操作开始时清空 */
  const lastError = ref<CategoryActionError>("")
  const logText = (key: string, fallback: string): string => i18n[key] || fallback
  const safeSaveFailed = (): string => logText("saveFailed", "保存失败，请稍后重试")

  const buildSpec = (
    action: string,
    titleKey: string,
    titleFallback: string,
    target?: string,
  ): OperationLogSpec => ({
    module: "statusBar",
    action,
    title: logText(titleKey, titleFallback),
    target,
  })

  /**
   * 包装一次分类写操作：空名/重名校验失败（动作未开始）不记；
   * 落盘失败与异常各记一条失败结果，成功记一条；不记录除分类名/功能 id 之外的数据。
   */
  const runLoggedCategoryOperation = async (
    spec: OperationLogSpec,
    task: () => Promise<CategoryActionError>,
  ): Promise<CategoryActionError> => {
    const startedAt = Date.now()
    try {
      const result = await task()
      if (result === "") {
        reportOperation(spec, {
          outcome: "success",
          durationMs: Date.now() - startedAt,
        })
      } else if (result === "saveFailed") {
        reportOperation(spec, {
          outcome: "failed",
          error: safeSaveFailed(),
          durationMs: Date.now() - startedAt,
        })
      }
      return result
    } catch (error) {
      reportOperation(spec, {
        outcome: "failed",
        error: safeSaveFailed(),
        durationMs: Date.now() - startedAt,
      })
      throw error
    }
  }

  // 写队列：读-改-写必须串行，避免并发保存互相覆盖
  let writeQueue: Promise<unknown> = Promise.resolve()
  const runExclusive = <T>(task: () => Promise<T>): Promise<T> => {
    const run = writeQueue.then(task, task)
    writeQueue = run.catch(() => undefined)
    return run
  }

  // 启动时异步加载：先加载分类列表，再加载归属映射并按有效分类过滤悬挂引用
  // （存储损坏/外部篡改可能残留指向已不存在分类的 id，导致 badge 常亮但无对应 Tab）
  // 加载任务进入同一队列，保证用户操作不会早于加载完成而随后被覆盖
  const load = runExclusive(async () => {
    // TypedStorage 已对数组/对象做类型校验并回退默认值
    categories.value = await storage.categories.loadOrDefault()
    const map = await storage.featureCategory.loadOrDefault()
    assignment.value = Object.fromEntries(
      Object.entries(map).filter(([, cid]) =>
        categories.value.some((c) => c.id === cid)),
    )
  })
  void load

  const categoryOf = (featureId: string): string | null =>
    assignment.value[featureId] ?? null

  /** 清除写盘失败提示（如抽屉关闭时） */
  const clearError = (): void => {
    lastError.value = ""
  }

  /** 新建分类，返回错误提示（成功返回空串） */
  const addCategory = (name: string): Promise<CategoryActionError> =>
    runExclusive(() => runLoggedCategoryOperation(
      buildSpec("category.add", "logCategoryAdd", "新建分类", name.trim() || undefined),
      async () => {
        lastError.value = ""
        const error = validateName(name, categories.value)
        if (error) return error

        const previous = categories.value
        categories.value = [
          ...previous,
          {
            id: crypto.randomUUID(),
            name: name.trim(),
          },
        ]
        if (!(await storage.categories.save(categories.value))) {
          categories.value = previous
          lastError.value = "saveFailed"
          return "saveFailed"
        }
        return ""
      },
    ))

  /** 重命名分类，返回错误提示（成功返回空串） */
  const renameCategory = (id: string, name: string): Promise<CategoryActionError> =>
    runExclusive(() => runLoggedCategoryOperation(
      buildSpec("category.rename", "logCategoryRename", "重命名分类", name.trim() || undefined),
      async () => {
        lastError.value = ""
        const error = validateName(name, categories.value, id)
        if (error) return error

        const previous = categories.value
        categories.value = previous.map((c) =>
          c.id === id
            ? {
                ...c,
                name: name.trim(),
              }
            : c,
        )
        if (!(await storage.categories.save(categories.value))) {
          categories.value = previous
          lastError.value = "saveFailed"
          return "saveFailed"
        }
        return ""
      },
    ))

  /** 删除分类，成员自动回到「未分类」 */
  const removeCategory = (id: string): Promise<CategoryActionError> =>
    runExclusive(() => runLoggedCategoryOperation(
      buildSpec(
        "category.remove",
        "logCategoryRemove",
        "删除分类",
        categories.value.find((c) => c.id === id)?.name || id,
      ),
      async () => {
        lastError.value = ""
        const previousCategories = categories.value
        const previousAssignment = assignment.value
        categories.value = previousCategories.filter((c) => c.id !== id)
        assignment.value = Object.fromEntries(
          Object.entries(previousAssignment).filter(([, cid]) => cid !== id),
        )
        const categoriesSaved = await storage.categories.save(categories.value)
        const assignmentSaved = await storage.featureCategory.save(assignment.value)
        if (!categoriesSaved || !assignmentSaved) {
          categories.value = previousCategories
          assignment.value = previousAssignment
          lastError.value = "saveFailed"
          return "saveFailed"
        }
        return ""
      },
    ))

  /** 分配功能归属，categoryId 为 null 表示移出分类 */
  const assignFeature = (featureId: string, categoryId: string | null): Promise<CategoryActionError> =>
    runExclusive(() => runLoggedCategoryOperation(
      buildSpec("category.assign", "logCategoryAssign", "分配功能分类", featureId),
      async () => {
        lastError.value = ""
        const previous = assignment.value
        const next = { ...previous }
        if (categoryId) {
          next[featureId] = categoryId
        } else {
          delete next[featureId]
        }
        assignment.value = next
        if (!(await storage.featureCategory.save(next))) {
          assignment.value = previous
          lastError.value = "saveFailed"
          return "saveFailed"
        }
        return ""
      },
    ))

  return {
    categories,
    assignment,
    lastError,
    categoryOf,
    clearError,
    addCategory,
    renameCategory,
    removeCategory,
    assignFeature,
  }
}

/** useFeatureCategories 的返回值；写操作结果与错误均以 i18n 键表达 */
export interface FeatureCategoryManager {
  categories: Ref<StatusBarCategory[]>
  assignment: Ref<FeatureCategoryMap>
  lastError: Ref<CategoryActionError>
  categoryOf: (featureId: string) => string | null
  clearError: () => void
  addCategory: (name: string) => Promise<CategoryActionError>
  renameCategory: (id: string, name: string) => Promise<CategoryActionError>
  removeCategory: (id: string) => Promise<CategoryActionError>
  assignFeature: (featureId: string, categoryId: string | null) => Promise<CategoryActionError>
}
