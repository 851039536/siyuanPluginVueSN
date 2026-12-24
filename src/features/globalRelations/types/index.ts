/**
 * 全局关系列表功能 - 类型定义 + 管理器类
 *
 * 基于思源 refs 表查询全库文档间的双向链接（引用/反向链接）关系，
 * 通过共享 Modal 辅助工具创建弹窗界面。
 *
 * ⚠️ 关系模型为「文档对（无向）」：A→B 与 B→A 同时存在时合并为一条 `A ↔ B`，
 * 行上的 `refCount` 为两方向之和，展开后按方向分区展示明细。
 */
import type { Plugin } from "siyuan"
import type { IRefFile } from "@/api"
import type { ModalAppInstance } from "@/utils/vueAppHelper"
import { createModalVueApp } from "@/utils/vueAppHelper"
import GlobalRelationsPanel from "../index.vue"

/** 全局关系列表面板国际化文案接口 */
export interface GlobalRelationsI18n {
  panelTitle: string
  description: string
  refresh: string
  loading: string
  noRelations: string
  loadFailed: string
  searchPlaceholder: string
  directionAll: string
  directionBidirectional: string
  directionUnidirectional: string
  totalRelations: string
  involvedDocs: string
  bidirectionalCount: string
  unidirectionalCount: string
  refCount: string
  anchorText: string
  backlinkDocs: string
  noAnchorText: string
  noBacklinkDocs: string
  close: string
  bidirectionalBadge: string
  loadDetailFailed: string
  truncatedHint: string
  /** 展开详情按钮的可访问名称 */
  expandDetails: string
  /** 收起详情按钮的可访问名称 */
  collapseDetails: string
  /** 锚文本超限提示（含 {max} 占位符） */
  anchorTextTruncated: string
  /** 反链/提及超限提示（含 {max} 占位符） */
  backlinkTruncated: string
  /** 操作日志文案：查询全局关系 */
  logQuery: string
  /** 操作日志文案：查询某条关系详情 */
  logQueryDetail: string
  /** 操作日志文案：打开文档 */
  logOpenDoc: string
  /** 操作日志文案：打开文档失败 */
  logOpenDocFailed: string
  /** 操作日志目标：全库文档关系 */
  logTargetAll: string
  /** 操作日志事实标签：引用方向数 */
  logFactDirections: string
  /** 操作日志事实标签：锚文本数 */
  logFactAnchors: string
  /** 操作日志事实标签：反链/提及文档数 */
  logFactBacklinks: string
  /** 操作日志事实标签：文档 ID */
  logFactDocId: string
}

/** 关系中的一方文档（文档级，来自 blocks 表的 content / hpath） */
export interface RelationDoc {
  /** 文档块 ID */
  id: string
  /** 文档标题（blocks.content，可能为空串） */
  name: string
  /** 人类可读路径（blocks.hpath） */
  hPath: string
}

/**
 * 单个方向的引用明细（按需加载）
 *
 * 双向关系行会有两项（A→B、B→A）；单向关系行只有一项。
 */
export interface RelationDirection {
  /** 引用方文档 */
  from: RelationDoc
  /** 被引用方文档 */
  to: RelationDoc
  /** 该方向的引用数（refs 行数） */
  refCount: number
  /** 该方向的引用锚文本（DISTINCT，最多 DETAIL_ANCHOR_LIMIT 条） */
  anchorTexts: string[]
  /** 锚文本是否因超限被截断 */
  anchorTruncated: boolean
  /** 该方向目标文档的反链 + 提及文档（最多 DETAIL_BACKLINK_LIMIT 条） */
  backlinkDocs: IRefFile[]
  /** 反链/提及是否因超限被截断 */
  backlinkTruncated: boolean
}

/**
 * 单条文档间关系记录（一条 = 一个无向文档对）
 */
export interface GlobalRelationRow {
  /** 文档对稳定键（`${aId}-${bId}`，用于 v-for key 与详情元素 id） */
  pairKey: string
  /** 规范序文档 A（id 字典序较小者） */
  docA: RelationDoc
  /** 规范序文档 B（id 字典序较大者） */
  docB: RelationDoc
  /** A → B 的引用数 */
  aToB: number
  /** B → A 的引用数 */
  bToA: number
  /** 引用总数（aToB + bToA） */
  refCount: number
  /** 是否双向引用（两方向都 > 0） */
  bidirectional: boolean
  /** 引用方向明细（按需加载；单向 1 项、双向 2 项） */
  directions?: RelationDirection[]
  /** 详情加载中 */
  detailsLoading?: boolean
  /** 详情已展开 */
  detailsExpanded?: boolean
  /** 详情加载失败标记 */
  detailsFailed?: boolean
}

/** 关系总览统计（独立聚合查询，不受列表 500 行截断影响） */
export interface GlobalRelationStats {
  /** 文档对总数 */
  total: number
  /** 涉及文档数 */
  docs: number
  /** 双向关系对数 */
  bidirectional: number
  /** 单向关系对数 */
  unidirectional: number
}

/** 方向筛选类型 */
export type DirectionFilter = "all" | "bidirectional" | "unidirectional"

/**
 * 全局关系列表管理器
 */
export class GlobalRelationsManager {
  private modal: ModalAppInstance

  constructor(plugin: Plugin) {
    // 使用共享 Modal 辅助工具创建弹窗
    this.modal = createModalVueApp(GlobalRelationsPanel, {
      maskId: "global-relations-mask",
      width: "840px",
      height: "82vh",
      getCloseHandler: () => this.close,
      buildProps: () => ({
        i18n: (plugin.i18n as unknown as { globalRelations?: GlobalRelationsI18n }).globalRelations || {},
        onClose: this.close,
      }),
    })
  }

  /**
   * 切换全局关系列表面板显示/隐藏
   */
  public toggle = (): void => {
    if (this.modal.visible) {
      this.close()
    } else {
      this.open()
    }
  }

  /**
   * 打开全局关系列表面板
   */
  private open(): void {
    this.modal.open()
  }

  /**
   * 关闭全局关系列表面板
   */
  private close = (): void => {
    this.modal.close()
  }

  /**
   * 销毁管理器（插件卸载时彻底清理 Modal 实例与 DOM）
   */
  public destroy(): void {
    this.modal.destroy()
  }
}
