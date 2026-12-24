/**
 * RSS文章操作组合式函数 — 文章列表/详情中的标记、收藏、打开等操作
 */
import type {
  Ref,
} from "vue"
import type {
  RssItem,
} from "../types"
import { reportOperation } from "@/utils/operationLog"

export interface ArticleOpsDeps {
  items: Ref<RssItem[]>
  selectedItem: Ref<RssItem | null>
  showItemDetail: Ref<boolean>
  /** 持久化 items 变更；返回 false 表示写盘失败（未返回结果时按成功处理） */
  persist: () => Promise<unknown>
  /** 本功能文案（操作日志标题/安全失败说明） */
  i18n?: Record<string, string>
}

export function useArticleOps(deps: ArticleOpsDeps) {
  const {
    items,
    selectedItem,
    showItemDetail,
    persist,
    i18n = {},
  } = deps

  /** 持久化失败时的安全说明（不把底层异常原文带进日志） */
  const saveFailed = (): { outcome: "failed", error: string } => ({
    outcome: "failed",
    error: i18n.logSaveFailed || "",
  })

  /**
   * 标记所有文章为已读
   */
  async function markAllAsRead(itemsToMark?: RssItem[]) {
    const target = itemsToMark ?? items.value
    if (!Array.isArray(target)) return
    const unreadCount = target.filter((i) => !i.read).length
    target.forEach((i) => {
      i.read = true
    })
    const saved = await persist()
    // 没有未读项时是无事可做的空操作，不记日志
    if (unreadCount === 0) return
    reportOperation({
      module: "rssReader",
      action: "article.markRead",
      title: i18n.logMarkRead || "",
      facts: [{ label: i18n.logMarkedCount || "", value: String(unreadCount) }],
    }, saved !== false ? { outcome: "success" } : saveFailed())
  }

  /**
   * 切换收藏状态（feedId + link 联合主键：不同订阅源可能转载同一 link，单 link 会错改第一条）
   */
  async function toggleStar(feedId: string, itemLink: string) {
    if (!Array.isArray(items.value)) return
    const item = items.value.find((i) => i.feedId === feedId && i.link === itemLink)
    if (item) {
      item.starred = !item.starred
      const saved = await persist()
      reportOperation({
        module: "rssReader",
        action: "article.star",
        title: i18n.logToggleStar || "",
        target: item.title,
        facts: [{
          label: i18n.logStarState || "",
          value: item.starred ? (i18n.logStarred || "") : (i18n.logUnstarred || ""),
        }],
      }, saved !== false ? { outcome: "success" } : saveFailed())
    }
  }

  /**
   * 打开文章详情
   */
  function openItemDetail(item: RssItem) {
    // 标记为已读
    if (!item.read) {
      item.read = true
      const spec = {
        module: "rssReader" as const,
        action: "article.markRead",
        title: i18n.logMarkRead || "",
        target: item.title,
        facts: [{ label: i18n.logMarkedCount || "", value: "1" }],
      }
      void persist().then((saved) => {
        reportOperation(spec, saved !== false ? { outcome: "success" } : saveFailed())
      }).catch(() => {
        reportOperation(spec, saveFailed())
      })
    }
    selectedItem.value = item
    showItemDetail.value = true
  }

  /**
   * 关闭文章详情
   */
  function closeItemDetail() {
    showItemDetail.value = false
    selectedItem.value = null
  }

  /**
   * 在浏览器中打开文章（仅放行 http/https，防 javascript: 等伪 scheme）
   */
  function openInBrowser(item: RssItem) {
    if (item.link && /^https?:\/\//i.test(item.link)) {
      window.open(item.link, "_blank")
    }
  }

  return {
    markAllAsRead,
    toggleStar,
    openItemDetail,
    closeItemDetail,
    openInBrowser,
  }
}
