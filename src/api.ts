/**
 * Copyright (c) 2023 frostime. All rights reserved.
 * https://github.com/frostime/sy-plugin-template-vite
 *
 * See API Document in [API.md](https://github.com/siyuan-note/siyuan/blob/master/API.md)
 * API 文档见 [API_zh_CN.md](https://github.com/siyuan-note/siyuan/blob/master/API_zh_CN.md)
 */

import {
  fetchSyncPost,
  IWebSocketData,
} from "siyuan"
import { getErrorMessage } from "@/utils/stringUtils"

/**
 * 思源笔记 API 基础 URL
 */
export const SIYUAN_API_BASE_URL = "http://127.0.0.1:6806"

async function request(url: string, data: any) {
  try {
    const response: IWebSocketData = await fetchSyncPost(url, data)
    const res = response.code === 0 ? response.data : null
    return res
  } catch {
    return null
  }
}

/** 与 `requestOrThrow` 相同，但保留顶层响应字段（SQL 的 `limit` / `truncated` 等元数据） */
async function requestResponseOrThrow(url: string, data: any): Promise<IWebSocketData> {
  let response: IWebSocketData
  try {
    response = await fetchSyncPost(url, data)
  } catch (e: unknown) {
    throw new Error(getErrorMessage(e) || `API request failed: ${url}`)
  }
  if (response.code !== 0) {
    throw new Error(response.msg || `API error: ${url}`)
  }
  return response
}

async function requestOrThrow(url: string, data: any) {
  const response = await requestResponseOrThrow(url, data)
  return response.data ?? null
}

// **************************************** Noteboook ****************************************

export async function lsNotebooks(): Promise<IReslsNotebooks> {
  const url = "/api/notebook/lsNotebooks"
  return request(url, "")
}

export async function openNotebook(notebook: NotebookId) {
  const url = "/api/notebook/openNotebook"
  return request(url, { notebook })
}

export async function closeNotebook(notebook: NotebookId) {
  const url = "/api/notebook/closeNotebook"
  return request(url, { notebook })
}

export async function renameNotebook(notebook: NotebookId, name: string) {
  const url = "/api/notebook/renameNotebook"
  return request(url, {
    notebook,
    name,
  })
}

export async function createNotebook(name: string): Promise<Notebook> {
  const url = "/api/notebook/createNotebook"
  return request(url, { name })
}

export async function removeNotebook(notebook: NotebookId) {
  const url = "/api/notebook/removeNotebook"
  return request(url, { notebook })
}

export async function getNotebookConf(
  notebook: NotebookId,
): Promise<IResGetNotebookConf> {
  const data = { notebook }
  const url = "/api/notebook/getNotebookConf"
  return request(url, data)
}

export async function setNotebookConf(
  notebook: NotebookId,
  conf: NotebookConf,
): Promise<NotebookConf> {
  const data = {
    notebook,
    conf,
  }
  const url = "/api/notebook/setNotebookConf"
  return request(url, data)
}

// **************************************** File Tree ****************************************
export async function createDocWithMd(
  notebook: NotebookId,
  path: string,
  markdown: string,
): Promise<DocumentId> {
  const data = {
    notebook,
    path,
    markdown,
  }
  const url = "/api/filetree/createDocWithMd"
  return request(url, data)
}

export async function renameDoc(
  notebook: NotebookId,
  path: string,
  title: string,
): Promise<DocumentId> {
  const data = {
    doc: notebook,
    path,
    title,
  }
  const url = "/api/filetree/renameDoc"
  return request(url, data)
}

/**
 * 根据 ID 重命名文档
 */
export async function renameDocById(
  id: DocumentId,
  title: string,
): Promise<DocumentId> {
  const data = {
    id,
    title,
  }
  const url = "/api/filetree/renameDocByID"
  return request(url, data)
}

export async function removeDoc(notebook: NotebookId, path: string) {
  const data = {
    notebook,
    path,
  }
  const url = "/api/filetree/removeDoc"
  return request(url, data)
}

/**
 * 根据 ID 删除文档
 */
export async function removeDocById(id: DocumentId) {
  const data = { id }
  const url = "/api/filetree/removeDocByID"
  return request(url, data)
}

export async function moveDocs(
  fromPaths: string[],
  toNotebook: NotebookId,
  toPath: string,
) {
  const data = {
    fromPaths,
    toNotebook,
    toPath,
  }
  const url = "/api/filetree/moveDocs"
  return request(url, data)
}

/**
 * 根据 ID 移动文档
 */
export async function moveDocsById(
  fromIDs: DocumentId[],
  toID: DocumentId,
) {
  const data = {
    fromIDs,
    toID,
  }
  const url = "/api/filetree/moveDocsByID"
  return request(url, data)
}

export async function getHPathByPath(
  notebook: NotebookId,
  path: string,
): Promise<string> {
  const data = {
    notebook,
    path,
  }
  const url = "/api/filetree/getHPathByPath"
  return request(url, data)
}

export async function getHPathByID(id: BlockId): Promise<string> {
  const data = {
    id,
  }
  const url = "/api/filetree/getHPathByID"
  return request(url, data)
}

export async function getIDsByHPath(
  notebook: NotebookId,
  path: string,
): Promise<BlockId[]> {
  const data = {
    notebook,
    path,
  }
  const url = "/api/filetree/getIDsByHPath"
  return request(url, data)
}

export interface IFile {
  id: string
  name: string
  icon: string
  path: string
  alias: string
  memo: string
  bookmark: string
  count: number
  size: number
  hSize: string
  mtime: number
  ctime: number
  hMtime: string
  hCtime: string
  subFileCount: number
}

export interface IListDocsByPathResponse {
  box: string
  path: string
  files: IFile[]
}

/** getDoc 返回的文档详情（created/updated 为 YYYYMMDDHHMMSS 格式字符串） */
export interface DocDetail {
  id: string
  name: string
  icon: string
  memo: string
  path: string
  size: number
  fcount: number
  subFileCount: number
  created: string
  updated: string
  hCreated: string
  hUpdated: string
  content: string
  markdown: string
  /** SiYuan /api/filetree/getDoc 返回的块属性（可能是对象或 JSON 字符串，created/updated 可能在内） */
  ial?: string | { created?: string, updated?: string }
}

/**
 * 列出指定路径下的文档
 * @param notebook 笔记本 ID
 * @param path 文档路径，根目录为 "/"
 * @param sort 排序方式（默认 256 使用笔记本排序规则）
 * @param maxListCount 最大列出文档数（≤0 无限制）
 */
export async function listDocsByPath(
  notebook: NotebookId,
  path: string,
  sort: number = 256,
  maxListCount: number = 0,
): Promise<IListDocsByPathResponse> {
  const data = {
    notebook,
    path,
    sort,
    maxListCount,
  }
  const url = "/api/filetree/listDocsByPath"
  return request(url, data)
}

/**
 * 根据 ID 获取文档的存储路径
 * @param id 块 ID
 * @returns 包含 notebook（笔记本ID）和 path（文档路径）的对象
 */
export async function getPathByID(
  id: BlockId,
): Promise<{ notebook: string, path: string } | null> {
  const data = {
    id,
  }
  const url = "/api/filetree/getPathByID"
  return request(url, data)
}

/**
 * 块/文档是否存在（`/api/block/checkBlockExist`）。
 * 与 `request` 不同，这里把接口错误抛出，调用方才能区分「不存在」与「查询失败」；
 * 用于文档动态删除的二次复核，避免 SQL 索引滞后时把仍存在的文档报成删除。
 */
export async function checkBlockExist(id: BlockId): Promise<boolean> {
  const data = await requestOrThrow("/api/block/checkBlockExist", { id })
  return data === true
}

/**
 * 获取文档详情（含创建/更新时间、图标、备注、规模等元数据）
 * @param id 文档块 ID
 * @param mode 内容模式：0=DOM（默认），1=Markdown
 */
export async function getDoc(
  id: BlockId,
  mode: number = 0,
): Promise<DocDetail | null> {
  const data = {
    id,
    mode,
  }
  const url = "/api/filetree/getDoc"
  return request(url, data)
}

// **************************************** Ref（反向链接/提及） ****************************************

/**
 * getBacklink2 返回的反链/反提及条目（对齐思源前端 IBlockTree 结构）
 * 注意：该结构只有 hPath（人类可读路径），没有 path 字段
 */
export interface IRefFile {
  box: string
  id: string
  name: string
  hPath: string
}

/** getBacklink2 通用返回结构：backlinks=文档级引用，backmentions=块级提及聚合 */
export interface IGetBacklinkResponse {
  backlinks: IRefFile[]
  backmentions: IRefFile[]
}

/**
 * 获取引用/提及当前文档的文档列表（反链 + 反提及）
 * 使用 getBacklink2 官方 API（思源前端反链面板同款），一次返回 backlinks 与 backmentions。
 * k/mk 传空串表示不过滤，sort/mSort 传 "0" 表示默认排序
 * @param id 块 ID
 */
export async function getBacklink(
  id: BlockId,
): Promise<IGetBacklinkResponse | null> {
  const data = {
    id,
    k: "",
    mk: "",
    sort: "0",
    mSort: "0",
  }
  const url = "/api/ref/getBacklink2"
  return request(url, data)
}

/**
 * 合并 getBacklink2 的 backlinks + backmentions，按 id 去重。
 * 纯数据整理（不发起请求）：拆出以便调用方先用 `getBacklink()` 的 null 判定区分
 * 「请求失败」与「结果为空」，避免把失败当成正常空态。
 * @param res getBacklink2 返回体（传 null 等价于空结果）
 * @param limit 可选上限，超出即截断（不传则不限制）
 * @returns 去重后的文档列表
 */
export function mergeBacklinkDocs(
  res: IGetBacklinkResponse | null,
  limit?: number,
): IRefFile[] {
  const seen = new Set<string>()
  const docs: IRefFile[] = []
  const files = [
    ...(res?.backlinks ?? []),
    ...(res?.backmentions ?? []),
  ]
  for (const file of files) {
    if (seen.has(file.id)) continue
    seen.add(file.id)
    docs.push({
      id: file.id,
      name: file.name,
      hPath: file.hPath || "",
      box: file.box || "",
    })
    if (limit !== undefined && docs.length >= limit) break
  }
  return docs
}

/**
 * 获取反链文档列表（反链 + 反提及合并、按 id 去重）。
 * 收敛 globalRelations 与 docNavigation 中逐行同构的合并去重逻辑。
 * ⚠️ 内部 `getBacklink()` 失败时返回空数组（与「无反链」不可区分）；
 * 需要区分失败与空态的调用方请直接用 `getBacklink()` + `mergeBacklinkDocs()`。
 * @param id 目标块 ID
 * @param limit 可选上限，超出即截断（不传则不限制）
 * @returns 去重后的文档列表；请求失败或空 id 返回空数组
 */
export async function getBacklinkDocs(
  id: BlockId,
  limit?: number,
): Promise<IRefFile[]> {
  if (!id) return []
  const res = await getBacklink(id)
  return mergeBacklinkDocs(res, limit)
}

// **************************************** Asset Files ****************************************

export async function upload(
  assetsDirPath: string,
  files: any[],
): Promise<IResUpload> {
  const form = new FormData()
  form.append("assetsDirPath", assetsDirPath)
  for (const file of files) {
    form.append("file[]", file)
  }
  const url = "/api/asset/upload"
  return request(url, form)
}

/**
 * 全量重建资源内容索引
 */
export async function fullReindexAssetContent(): Promise<null> {
  const url = "/api/asset/fullReindexAssetContent"
  return requestOrThrow(url, {})
}

/**
 * 解析资源路径为操作系统绝对路径
 * @param path 资源相对路径（如 assets/xxx.png）
 */
export async function resolveAssetPath(path: string): Promise<string> {
  const url = "/api/asset/resolveAssetPath"
  return request(url, { path })
}

/** 资源文件信息 */
export interface AssetInfo {
  path: string
  name: string
  type: string
  size: number
  box: string
  docpath: string
  hash: string
}

/**
 * 获取文档引用的所有资源文件列表
 * @param id 文档块 ID
 */
export async function getDocAssets(id: string): Promise<{ assets: AssetInfo[] }> {
  const url = "/api/asset/getDocAssets"
  return request(url, { id })
}

/**
 * 获取文档直接引用的图片资源路径列表
 * @param id 文档块 ID
 */
export async function getDocImageAssets(id: string): Promise<string[]> {
  const url = "/api/asset/getDocImageAssets"
  return request(url, { id })
}

/**
 * 重命名资源文件（自动更新所有引用）
 *
 * 内核接口在新版本把第二个参数改为 `name`（仅文件名），旧版本是 `newPath`（完整相对路径）。
 * 这里同时携带两者：Gin 绑定会忽略多余字段，新老内核都能取到自己需要的参数。
 * @param oldPath 旧路径
 * @param newPath 新路径（同目录改名场景，`name` 取最后一段）
 */
export async function renameAsset(oldPath: string, newPath: string): Promise<null> {
  const url = "/api/asset/renameAsset"
  const name = newPath.split("/").pop() || newPath
  const response = await fetchSyncPost(url, {
    oldPath,
    newPath,
    name,
  })
  if (response.code !== 0) {
    throw new Error(response.msg || `renameAsset failed (code: ${response.code})`)
  }
  return null
}

/** 插入本地资源返回结果 */
export interface InsertLocalAssetsResult {
  succMap: Record<string, string>
  errFiles: string[]
}

/**
 * 插入本地资源文件到 assets 目录
 * @param assetPaths 本地文件绝对路径列表
 * @param id 目标文档块 ID
 */
export async function insertLocalAssets(
  assetPaths: string[],
  id: string,
): Promise<InsertLocalAssetsResult> {
  const url = "/api/asset/insertLocalAssets"
  return request(url, {
    assetPaths,
    id,
  })
}

/**
 * 获取丢失资源列表（有引用但文件不存在）
 */
export async function getMissingAssets(): Promise<string[]> {
  const url = "/api/asset/getMissingAssets"
  return requestOrThrow(url, {})
}

/**
 * 获取未使用资源列表（文件存在但无引用）
 */
export async function getUnusedAssets(): Promise<string[]> {
  const url = "/api/asset/getUnusedAssets"
  return requestOrThrow(url, {})
}

/**
 * 删除单个未使用资源
 * @param path 资源相对路径
 */
export async function removeUnusedAsset(path: string): Promise<null> {
  const url = "/api/asset/removeUnusedAsset"
  return requestOrThrow(url, { path })
}

/**
 * 删除所有未使用资源
 */
export async function removeUnusedAssets(): Promise<null> {
  const url = "/api/asset/removeUnusedAssets"
  return requestOrThrow(url, {})
}

// **************************************** Block ****************************************
type DataType = "markdown" | "dom"
export async function insertBlock(
  dataType: DataType,
  data: string,
  nextID?: BlockId,
  previousID?: BlockId,
  parentID?: BlockId,
): Promise<IResdoOperations[]> {
  const payload = {
    dataType,
    data,
    nextID,
    previousID,
    parentID,
  }
  const url = "/api/block/insertBlock"
  return request(url, payload)
}

export async function prependBlock(
  dataType: DataType,
  data: string,
  parentID: BlockId | DocumentId,
): Promise<IResdoOperations[]> {
  const payload = {
    dataType,
    data,
    parentID,
  }
  const url = "/api/block/prependBlock"
  return request(url, payload)
}

export async function appendBlock(
  dataType: DataType,
  data: string,
  parentID: BlockId | DocumentId,
): Promise<IResdoOperations[]> {
  const payload = {
    dataType,
    data,
    parentID,
  }
  const url = "/api/block/appendBlock"
  return request(url, payload)
}

export async function updateBlock(
  dataType: DataType,
  data: string,
  id: BlockId,
): Promise<IResdoOperations[]> {
  const payload = {
    dataType,
    data,
    id,
  }
  const url = "/api/block/updateBlock"
  return request(url, payload)
}

export async function deleteBlock(id: BlockId): Promise<IResdoOperations[]> {
  const data = {
    id,
  }
  const url = "/api/block/deleteBlock"
  return request(url, data)
}

export async function moveBlock(
  id: BlockId,
  previousID?: PreviousID,
  parentID?: ParentID,
): Promise<IResdoOperations[]> {
  const data = {
    id,
    previousID,
    parentID,
  }
  const url = "/api/block/moveBlock"
  return request(url, data)
}

export async function getBlockKramdown(
  id: BlockId,
): Promise<IResGetBlockKramdown> {
  const data = {
    id,
  }
  const url = "/api/block/getBlockKramdown"
  return request(url, data)
}

/**
 * 获取块的 Markdown 内容（用于拖拽块时只读取块内容）
 * @param blockId 块 ID
 * @returns 块的 Markdown 内容字符串
 */
export async function getBlockMarkdown(
  blockId: string,
): Promise<string | null> {
  try {
    // 方法1: 使用 getBlockKramdown 获取单个块内容
    const kramdownData = await getBlockKramdown(blockId)

    // 注意：getBlockKramdown 返回的是 kramdown 属性，不是 content
    if (kramdownData && kramdownData.kramdown) {
      let content = kramdownData.kramdown

      // 移除思源特有的属性标记（如 {: id="xxx" updated="xxx"}）
      content = content.replace(
        /\n\{: id="[^"]*"(?:\s+updated="[^"]*")?\}$/g,
        "",
      )
      content = content.trim()

      return content
    }

    console.warn("getBlockKramdown 返回空内容")
    return null
  } catch (error) {
    console.error("获取块 Markdown 内容失败:", error)
    return null
  }
}

export async function getChildBlocks(
  id: BlockId,
): Promise<IResGetChildBlock[]> {
  const data = {
    id,
  }
  const url = "/api/block/getChildBlocks"
  return request(url, data)
}

export async function transferBlockRef(
  fromID: BlockId,
  toID: BlockId,
  refIDs: BlockId[],
) {
  const data = {
    fromID,
    toID,
    refIDs,
  }
  const url = "/api/block/transferBlockRef"
  return request(url, data)
}

// **************************************** Attributes ****************************************
export async function setBlockAttrs(
  id: BlockId,
  attrs: Record<string, string | null>,
) {
  const data = {
    id,
    attrs,
  }
  const url = "/api/attr/setBlockAttrs"
  return request(url, data)
}

export async function getBlockAttrs(
  id: BlockId,
): Promise<{ [key: string]: string }> {
  const data = {
    id,
  }
  const url = "/api/attr/getBlockAttrs"
  return request(url, data)
}

// **************************************** Tag ****************************************

export interface TagInfo {
  name: string
  label: string
  children: TagInfo[] | null
  type: string
  depth: number
  count: number
}

export async function listTags(): Promise<TagInfo[]> {
  const url = "/api/tag/list"
  return request(url, {})
}

// **************************************** SQL ****************************************

/**
 * `/api/query/sql` 的完整结果：
 * 思源（3.9.0 实测）会对**未显式写 LIMIT** 的查询施加 `search.limit`（默认 64）并截断，
 * 顶层 `limit` / `truncated` 说明这一点。只拿 `data` 会把缺行误当成“记录消失”。
 */
export interface SqlQueryResult {
  rows: any[]
  /** 服务端施加的默认行数上限；显式 LIMIT 时为 0 */
  limit: number
  /** true 表示结果被截断，rows 不是完整结果 */
  truncated: boolean
}

/**
 * 执行 SQL 并保留 `limit` / `truncated` 元数据；失败时抛出带内核 msg 的错误。
 * 需要完整结果集的调用方应自行写显式 LIMIT（并分页），再用 `truncated` 兜底。
 */
export async function sqlWithMeta(stmt: string): Promise<SqlQueryResult> {
  const response = await requestResponseOrThrow("/api/query/sql", { stmt }) as IWebSocketData & {
    limit?: unknown
    truncated?: unknown
  }
  const data = response.data
  return {
    rows: Array.isArray(data) ? data : [],
    limit: Number(response.limit ?? 0) || 0,
    truncated: response.truncated === true,
  }
}

/**
 * 执行 SQL 并返回数据行（失败返回 null，保持历史尽力而为语义）。
 * 结果被服务端截断（未写 LIMIT 且超过 `search.limit`）时打告警，避免静默丢行。
 */
export async function sql(stmt: string): Promise<any[]> {
  try {
    const result = await sqlWithMeta(stmt)
    if (result.truncated) {
      const preview = stmt.replace(/\s+/g, " ").trim().slice(0, 120)
      console.warn(`[api] SQL 结果被服务端默认上限截断，请显式写 LIMIT 或分页：${preview}`)
    }
    return result.rows
  } catch {
    return null as unknown as any[]
  }
}

/**
 * 与 `sql()` 相同，但 SQL 出错（`code !== 0`）时抛出带内核 msg 的错误。
 * 供需要区分「查询结果为空」与「查询失败」的调用方使用（`sql()` 会把失败吞成 null）。
 * 结果被服务端截断时同样抛错，强制调用方显式 LIMIT / 分页，不能把不完整结果当全量。
 */
export async function sqlOrThrow(stmt: string): Promise<any[]> {
  const result = await sqlWithMeta(stmt)
  if (result.truncated) {
    throw new Error(`SQL result truncated by server default limit; add explicit LIMIT or paginate: ${stmt.slice(0, 120)}`)
  }
  return result.rows
}

export async function getBlockByID(blockId: string): Promise<Block> {
  const sqlScript = `select * from blocks where id ='${blockId}'`
  const data = await sql(sqlScript)
  return data[0]
}

/**
 * 通过块 ID 获取其所属的文档 ID（root_id）
 * @returns 文档 ID，查询失败或块不存在返回 null
 */
export async function getDocIdByBlockId(blockId: string): Promise<string | null> {
  try {
    const block = await getBlockByID(blockId)
    return block?.root_id || null
  } catch (error) {
    console.error("获取文档ID失败:", error)
    return null
  }
}

// **************************************** Template ****************************************

export async function render(
  id: DocumentId,
  path: string,
): Promise<IResGetTemplates> {
  const data = {
    id,
    path,
  }
  const url = "/api/template/render"
  return request(url, data)
}

export async function renderSprig(template: string): Promise<string> {
  const url = "/api/template/renderSprig"
  return request(url, { template })
}

// **************************************** File ****************************************

export async function getFile(path: string): Promise<any> {
  const data = {
    path,
  }
  const url = "/api/file/getFile"
  try {
    // 不使用 fetchSyncPost，因为它会尝试解析JSON
    // 直接使用 fetch 获取二进制数据
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(data),
    })

    if (!response.ok) {
      console.error("getFile HTTP error:", {
        path,
        status: response.status,
        statusText: response.statusText,
      })
      return null
    }

    // 使用 arrayBuffer 获取原始二进制，再创建 Blob
    // Electron 环境下 response.blob() 可能返回无法正确序列化到 FormData 的伪 Blob
    const arrayBuffer = await response.arrayBuffer()
    return new Blob([arrayBuffer])
  } catch (error_msg) {
    console.error("getFile API error:", {
      path,
      error: error_msg,
    })
    return null
  }
}

export async function putFile(path: string, isDir: boolean, file: any): Promise<null> {
  const form = new FormData()
  form.append("path", path)
  form.append("isDir", isDir.toString())
  // Copyright (c) 2023, terwer.
  // https://github.com/terwer/siyuan-plugin-importer/blob/v1.4.1/src/api/kernel-api.ts
  form.append("modTime", Math.floor(Date.now() / 1000).toString())
  form.append("file", file)
  const url = "/api/file/putFile"
  // 使用原生 fetch 而非 fetchSyncPost —— 后者可能强制 Content-Type: application/json，
  // 导致 FormData 中的二进制文件数据在 JSON 序列化时丢失（文件仅剩 ~52 字节元数据）
  const fetchResp = await fetch(url, {
    method: "POST",
    body: form,
  })
  const response = await fetchResp.json()
  if (response.code !== 0) {
    throw new Error(response.msg || `putFile failed (code: ${response.code})`)
  }
  return null
}

export async function removeFile(path: string): Promise<null> {
  const url = "/api/file/removeFile"
  const response = await fetchSyncPost(url, { path })
  if (response.code !== 0) {
    throw new Error(response.msg || `removeFile failed (code: ${response.code})`)
  }
  return null
}

/**
 * 重命名/移动文件（底层文件操作，不更新文档引用）
 * 与 renameAsset 不同，此 API 直接操作文件系统
 */
export async function renameFile(path: string, newPath: string): Promise<null> {
  const url = "/api/file/renameFile"
  const response = await fetchSyncPost(url, {
    path,
    newPath,
  })
  if (response.code !== 0) {
    throw new Error(response.msg || `renameFile failed (code: ${response.code})`)
  }
  return null
}

export async function readDir(path: string): Promise<IResReadDir[]> {
  const data = {
    path,
  }
  const url = "/api/file/readDir"
  return request(url, data)
}

// **************************************** Export ****************************************

export async function exportMdContent(
  id: DocumentId,
): Promise<IResExportMdContent> {
  const data = {
    id,
  }
  const url = "/api/export/exportMdContent"
  return request(url, data)
}

export async function exportResources(
  paths: string[],
  name: string,
): Promise<IResExportResources> {
  const data = {
    paths,
    name,
  }
  const url = "/api/export/exportResources"
  return request(url, data)
}

/**
 * 导出笔记本为 Markdown，返回生成的 ZIP 文件路径
 */
export async function exportNotebookMd(notebook: string): Promise<string> {
  const url = "/api/export/exportNotebookMd"
  const data = await requestOrThrow(url, { notebook })
  const zip = data?.zip
  if (!zip) throw new Error(`Missing zip path in response: ${url}`)
  return zip
}

/**
 * 导出数据（用于备份）；省略 tempDir 时思源生成 ZIP 并在返回值 data.zip 中给出路径
 */
export async function exportData(tempDir?: string): Promise<any> {
  const url = "/api/export/exportData"
  return requestOrThrow(url, tempDir ? { tempDir } : {})
}

/**
 * 下载导出 API 生成的 ZIP 文件（二进制），zipPath 为导出接口返回的相对路径
 */
export async function fetchExportZip(zipPath: string): Promise<Blob> {
  const response = await fetch(zipPath)
  if (!response.ok) {
    throw new Error(`Download export zip failed: ${response.status}`)
  }
  return response.blob()
}

/**
 * 导入数据（用于恢复备份）
 */
export async function importData(tempDir: string): Promise<any> {
  const formData = new FormData()
  formData.append("tempDir", tempDir)
  const response = await fetch("/api/import/importData", {
    method: "POST",
    body: formData,
  })
  return response.json()
}

// **************************************** Convert ****************************************

export type PandocArgs = string
export async function pandoc(args: PandocArgs[]) {
  const data = {
    args,
  }
  const url = "/api/convert/pandoc"
  return request(url, data)
}

// **************************************** Notification ****************************************

// /api/notification/pushMsg
// {
//     "msg": "test",
//     "timeout": 7000
//   }
export async function pushMsg(msg: string, timeout: number = 7000, type: string = "info") {
  const payload = {
    msg,
    timeout,
    type,
  }
  const url = "/api/notification/pushMsg"
  return request(url, payload)
}

export async function pushErrMsg(msg: string, timeout: number = 7000) {
  const payload = {
    msg,
    timeout,
  }
  const url = "/api/notification/pushErrMsg"
  return request(url, payload)
}

// **************************************** Network ****************************************
export async function forwardProxy(
  url: string,
  method: string = "GET",
  payload: any = {},
  headers: any[] = [],
  timeout: number = 7000,
  contentType: string = "text/html",
): Promise<IResForwardProxy> {
  const data = {
    url,
    method,
    timeout,
    contentType,
    headers,
    payload,
  }
  const url1 = "/api/network/forwardProxy"
  return request(url1, data)
}

// **************************************** System ****************************************

export async function bootProgress(): Promise<IResBootProgress> {
  return request("/api/system/bootProgress", {})
}

export async function version(): Promise<string> {
  return request("/api/system/version", {})
}

// 获取思源笔记当前系统时间
export async function currentTime(): Promise<number> {
  return request("/api/system/currentTime", {})
}

/**
 * 获取思源配置（包含工作区路径等系统信息）
 */
export async function getConf(): Promise<any> {
  return request("/api/system/getConf", {})
}

/**
 * 获取工作区根目录路径
 */
export async function getWorkspaceDir(): Promise<string> {
  const data = await getConf()
  return data?.conf?.system?.workspaceDir || ""
}

/**
 * 重新加载 UI
 */
export async function reloadUI(): Promise<void> {
  try {
    await fetchSyncPost("/api/ui/reloadUI", {})
  } catch (error) {
    console.error("重新加载 UI 失败:", error)
    throw error
  }
}

/**
 * 重载文件树
 */
export async function reloadFiletree(): Promise<void> {
  try {
    await fetchSyncPost("/api/ui/reloadFiletree", {})
  } catch (error) {
    console.error("重载文件树失败:", error)
    throw error
  }
}

/**
 * 重载标签树
 */
export async function reloadTag(): Promise<void> {
  try {
    await fetchSyncPost("/api/ui/reloadTag", {})
  } catch (error) {
    console.error("重载标签树失败:", error)
    throw error
  }
}

/**
 * 重载属性面板（需传入块 ID）
 * @param blockId 块 ID
 */
export async function reloadAttributeView(blockId: string): Promise<void> {
  try {
    await fetchSyncPost("/api/ui/reloadAttributeView", { id: blockId })
  } catch (error) {
    console.error("重载属性面板失败:", error)
    throw error
  }
}

/**
 * 重载 Protyle 编辑器（需传入文档 ID 或块 ID）
 * @param blockId 文档 ID 或块 ID
 */
export async function reloadProtyle(blockId: string): Promise<void> {
  try {
    await fetchSyncPost("/api/ui/reloadProtyle", { id: blockId })
  } catch (error) {
    console.error("重载 Protyle 编辑器失败:", error)
    throw error
  }
}

// **************************************** Repo / Cloud Sync ****************************************

/**
 * 将指定的本地历史快照上传到当前配置的云端同步服务
 * @param id 要上传的本地快照 ID
 * @param tag 快照关联的标签名
 */
export async function uploadCloudSnapshot(id: string, tag: string): Promise<null> {
  const url = "/api/repo/uploadCloudSnapshot"
  return request(url, {
    id,
    tag,
  })
}

// **************************************** Repo / Snapshot ****************************************

/** 快照信息 */
export interface SnapshotInfo {
  id: string
  memo: string
  createTime?: string
  created?: number
  hCreated?: string
  hCreateTime?: string
  hSize?: string
  count?: number
  size?: number
  tag?: string
  hTagUpdated?: string
  files?: SnapshotContentFile[] | null
  typesCount?: Array<{ type: string, count: number }>
  systemID?: string
  systemName?: string
  systemOS?: string
}

/** 快照内容/差异文件条目 */
export interface SnapshotContentFile {
  path: string
  status: string
}

/** 云端快照标签信息 */
export interface CloudSnapshotTag {
  tag: string
  snapshots: SnapshotInfo[]
}

/**
 * 创建本地快照
 * @param memo 快照备注说明
 * @returns 快照 ID（内核返回 `{ ID, Created }`，此处收敛为 ID；失败抛出）
 */
export async function createSnapshot(memo: string): Promise<string> {
  const url = "/api/repo/createSnapshot"
  const data = await requestOrThrow(url, { memo })
  const id = typeof data?.ID === "string" ? data.ID : ""
  if (!id) throw new Error("创建快照失败：接口未返回快照 ID")
  return id
}

/**
 * 获取本地快照列表
 * @param page 页码（从 1 开始）
 */
export async function getRepoSnapshots(page: number = 1): Promise<SnapshotInfo[]> {
  const url = "/api/repo/getRepoSnapshots"
  const data = await request(url, { page })
  return data?.snapshots ?? []
}

/**
 * 获取云端同步快照列表（严格版：失败抛出，供只读检查区分「无快照」与「读取失败」）
 * 对应思源内置同步（S3/WebDAV/官方云）使用的 /api/repo/getCloudRepoSnapshots。
 * @param page 页码（从 1 开始）
 */
export async function getCloudRepoSnapshotsStrict(page: number = 1): Promise<SnapshotInfo[]> {
  const data = await requestOrThrow("/api/repo/getCloudRepoSnapshots", { page })
  return Array.isArray(data?.snapshots) ? data.snapshots : []
}

/**
 * 获取本地快照列表（严格版：失败抛出，供同步检查区分「没有快照」与「读取失败」）
 * 对应 /api/repo/getRepoSnapshots，返回按创建时间倒序的快照元数据。
 * @param page 页码（从 1 开始）
 */
export async function getRepoSnapshotsStrict(page: number = 1): Promise<SnapshotInfo[]> {
  const data = await requestOrThrow("/api/repo/getRepoSnapshots", { page })
  return Array.isArray(data?.snapshots) ? data.snapshots : []
}

/**
 * 只读检查本地数据相对本地最新快照是否有改动
 * 对应官方「检查快照」/api/repo/checkSnapshot：不写仓库、不上传下载，仅返回 changed。
 */
export async function checkRepoSnapshot(): Promise<boolean> {
  const data = await requestOrThrow("/api/repo/checkSnapshot", {})
  return data?.changed === true
}

/**
 * 获取快照内容（文件列表或差异）
 * @param id 快照 ID
 */
export async function getRepoSnapshotContent(id: string, tag?: string): Promise<SnapshotContentFile[]> {
  const url = "/api/repo/getRepoSnapshotContent"
  try {
    // 走统一请求封装（fetchSyncPost）；失败时保持「返回空列表」的既有容错语义
    const data = await requestOrThrow(url, tag
      ? {
          id,
          tag,
        }
      : { id })
    if (Array.isArray(data)) return data
    return data?.files ?? data?.content ?? data?.diff ?? []
  } catch (e: unknown) {
    console.error("[dataSnapshot] getRepoSnapshotContent error:", getErrorMessage(e))
    return []
  }
}

/**
 * 恢复/检出指定快照（破坏性操作，会覆盖当前数据）
 * @param id 快照 ID
 */
export async function importRepo(id: string): Promise<null> {
  const url = "/api/repo/checkoutRepo"
  return requestOrThrow(url, { id })
}

/**
 * 获取云端快照标签列表
 * @param page 页码（从 1 开始）
 */
export async function getCloudRepoTagSnapshots(page: number = 1): Promise<CloudSnapshotTag[]> {
  const url = "/api/repo/getCloudRepoTagSnapshots"
  const data = await request(url, { page })
  if (!data) return []
  // 思源返回 { snapshots: [...] } 扁平列表，按 tag 分组
  const snapshots: SnapshotInfo[] = data.snapshots ?? []
  if (snapshots.length === 0) return []
  const grouped = new Map<string, SnapshotInfo[]>()
  for (const snap of snapshots) {
    const tag = snap.tag || "default"
    if (!grouped.has(tag)) grouped.set(tag, [])
    grouped.get(tag)!.push(snap)
  }
  return Array.from(grouped.entries()).map(([tag, snaps]) => ({
    tag,
    snapshots: snaps,
  }))
}

/**
 * 从云端下载快照
 * @param tag 云端标签名
 * @param id 快照 ID
 */
export async function downloadCloudSnapshot(tag: string, id: string): Promise<null> {
  const url = "/api/repo/downloadCloudSnapshot"
  return request(url, {
    tag,
    id,
  })
}

/**
 * 删除云端快照标签
 * @param tag 要删除的标签名
 */
export async function removeCloudRepoTag(tag: string): Promise<null> {
  const url = "/api/repo/removeCloudRepoTag"
  return request(url, { tag })
}

// **************************************** History（数据历史） ****************************************

/** 数据历史操作类型 */
export type HistoryOp =
  | "all"
  | "clean"
  | "update"
  | "delete"
  | "format"
  | "sync"
  | "replace"
  | "outline"

/** 单条历史记录项（来自 getHistoryItems） */
export interface HistoryItem {
  title: string
  path: string
  op: HistoryOp
  notebook: string
}

/** searchHistory 返回：histories 为快照时间点（unix 秒）字符串数组，具体条目需再调用 getHistoryItems */
export interface SearchHistoryResult {
  histories: string[]
  pageCount?: number
  totalCount?: number
}

/** getHistoryItems 返回：某时间点下的具体历史条目 */
export interface HistoryItemsResult {
  items: HistoryItem[]
}

/**
 * 搜索数据历史时间点（回收站/快照历史），按操作类型过滤。
 * 注意：内核内部接口，非公开 API。返回 histories 为快照时间点（unix 秒）字符串数组，
 * 具体删除/变更条目需再对每个时间点调用 getHistoryItems 获取。依赖「数据历史」功能开启。
 * @param op 操作类型，如 "delete"
 * @param type 历史类型：0=文档，2=资源，4=数据库
 * @param options 可选筛选：query 关键词 / notebook 笔记本 / page 页码（1 起）
 */
export async function searchHistory(
  op: HistoryOp = "all",
  type: number = 0,
  options: { query?: string, notebook?: string, page?: number } = {},
): Promise<SearchHistoryResult | null> {
  const url = "/api/history/searchHistory"
  return request(url, {
    op,
    type,
    query: options.query ?? "",
    notebook: options.notebook ?? "",
    page: options.page ?? 1,
  })
}

/**
 * 获取某个历史时间点下的具体条目（配合 searchHistory 使用）。
 * @param created searchHistory 返回的时间点字符串（unix 秒）
 * @param op 操作类型过滤，如 "delete"
 * @param type 历史类型：0=文档，2=资源，4=数据库
 * @param options 可选筛选：query 关键词 / notebook 笔记本
 */
export async function getHistoryItems(
  created: string,
  op: HistoryOp = "all",
  type: number = 0,
  options: { query?: string, notebook?: string } = {},
): Promise<HistoryItemsResult | null> {
  const url = "/api/history/getHistoryItems"
  return request(url, {
    created,
    op,
    type,
    query: options.query ?? "",
    notebook: options.notebook ?? "",
  })
}

/**
 * 读取一条已由内核列出的文档历史内容。仅用于只读预览，不提供回滚。
 * historyPath 必须原样来自 getHistoryItems，不能由界面或用户拼接。
 */
export async function getDocHistoryContent(
  historyPath: string,
): Promise<Record<string, unknown> | null> {
  const url = "/api/history/getDocHistoryContent"
  return request(url, { historyPath })
}
