// API 调试器核心逻辑 composable — 请求发送、历史记录、JSON 语法高亮
import type { Plugin } from "siyuan"
import type {
  Ref,
  ShallowRef,
} from "vue"
import type {
  ApiEndpointPreset,
  ApiRequestRecord,
  CustomHeader,
  HttpMethod,
} from "../types"
import type { OperationLogOutcome } from "@/utils/operationLog"
import {
  onMounted,
  onUnmounted,
  ref,
  shallowRef,
} from "vue"
import { SIYUAN_API_BASE_URL } from "@/api"
import { reportOperation } from "@/utils/operationLog"
import {
  escapeHtml,
  getErrorMessage,
} from "@/utils/stringUtils"
import { isValidHttpMethod } from "../types"
import { ApiDebuggerStorage } from "../types/storage"

const INITIAL_STATE = {
  method: "POST" as HttpMethod,
  path: "",
  requestBody: "{}",
  statusCode: null as number | null,
  responseBody: "",
  responseTime: 0,
  errorMessage: "",
}

let recordSeq = 0

/**
 * 操作日志安全目标：只保留主机。请求路径本身也可能是调用方传入的敏感值，
 * 因此与查询串、userinfo、请求头/体一起排除在日志之外。
 */
function resolveRequestTarget(baseUrl: string): string {
  try {
    return new URL(baseUrl).host
  } catch {
    return "siyuan-api"
  }
}

export function useApiDebugger(plugin: Plugin): {
  method: Ref<HttpMethod>
  path: Ref<string>
  requestBody: Ref<string>
  customHeaders: Ref<CustomHeader[]>
  loading: Ref<boolean>
  activeTab: Ref<"response" | "history">
  statusCode: Ref<number | null>
  responseBody: Ref<string>
  responseTime: Ref<number>
  errorMessage: Ref<string>
  history: ShallowRef<ApiRequestRecord[]>
  selectEndpoint: (preset: ApiEndpointPreset) => void
  addHeader: () => void
  removeHeader: (index: number) => void
  clearRequest: () => void
  sendRequest: () => Promise<void>
  replayRecord: (record: ApiRequestRecord) => void
  clearHistory: () => Promise<void>
  syntaxHighlight: (json: string) => string
} {
  const storage = new ApiDebuggerStorage(plugin)
  const i18n = (((plugin.i18n as Record<string, unknown> | undefined)?.apiDebugger) ?? {}) as Record<string, string>

  const method = ref(INITIAL_STATE.method)
  const path = ref(INITIAL_STATE.path)
  const requestBody = ref(INITIAL_STATE.requestBody)
  const customHeaders = ref<CustomHeader[]>([])
  const loading = ref(false)
  const activeTab = ref<"response" | "history">("response")
  const statusCode = ref(INITIAL_STATE.statusCode)
  const responseBody = ref(INITIAL_STATE.responseBody)
  const responseTime = ref(INITIAL_STATE.responseTime)
  const errorMessage = ref(INITIAL_STATE.errorMessage)
  const history = shallowRef<ApiRequestRecord[]>([])

  let disposed = false
  /** 在途请求的中止句柄：卸载时 abort，避免卸载后仍回调写状态 */
  let abortController: AbortController | null = null

  onMounted(async () => {
    const data = await storage.settings.loadOrDefault()
    if (disposed) return
    history.value = data.history.filter((record) => isValidHttpMethod(record.method))
  })

  onUnmounted(() => {
    disposed = true
    abortController?.abort()
    abortController = null
  })

  function selectEndpoint(preset: ApiEndpointPreset): void {
    path.value = preset.path
    requestBody.value = preset.defaultBody
  }

  function addHeader(): void {
    customHeaders.value.push({
      key: "",
      value: "",
    })
  }

  function removeHeader(index: number): void {
    customHeaders.value.splice(index, 1)
  }

  function clearRequest(): void {
    method.value = INITIAL_STATE.method
    path.value = INITIAL_STATE.path
    requestBody.value = INITIAL_STATE.requestBody
    statusCode.value = INITIAL_STATE.statusCode
    responseBody.value = INITIAL_STATE.responseBody
    responseTime.value = INITIAL_STATE.responseTime
    errorMessage.value = INITIAL_STATE.errorMessage
    customHeaders.value = []
  }

  function createRecord(
    success: boolean,
    status: number,
    body: string,
    errMsg?: string,
  ): ApiRequestRecord {
    return {
      id: ++recordSeq,
      timestamp: Date.now(),
      method: method.value,
      path: path.value,
      requestBody: requestBody.value,
      headers: [...customHeaders.value],
      statusCode: status,
      responseBody: body,
      responseTime: responseTime.value,
      success,
      errorMessage: errMsg,
    }
  }

  async function sendRequest(): Promise<void> {
    if (!path.value.trim()) {
      errorMessage.value = "请输入请求路径"
      return
    }

    try {
      JSON.parse(requestBody.value)
    } catch {
      errorMessage.value = "请求体JSON格式错误"
      return
    }

    loading.value = true
    errorMessage.value = ""
    statusCode.value = null
    responseBody.value = ""
    responseTime.value = 0

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    }
    for (const h of customHeaders.value) {
      if (h.key.trim())
        headers[h.key.trim()] = h.value
    }

    const startTime = performance.now()
    abortController = new AbortController()
    const { signal } = abortController
    // 发送时的请求方法/路径快照：日志只记方法、主机+无查询路径、状态码与耗时；不记请求头/请求体/响应体
    const sentMethod = method.value
    const logSpec = {
      module: "apiDebugger" as const,
      action: "request.send",
      title: i18n.logSendRequest,
      target: resolveRequestTarget(SIYUAN_API_BASE_URL),
    }
    const reportRequest = (
      outcome: OperationLogOutcome,
      status: number | null,
      durationMs: number,
      error?: string,
    ) => {
      const facts = [
        { label: i18n.logFactMethod, value: sentMethod },
        { label: i18n.logFactDuration, value: `${durationMs}ms` },
      ]
      if (status !== null) {
        facts.splice(1, 0, { label: i18n.logFactStatusCode, value: String(status) })
      }
      reportOperation(logSpec, {
        outcome,
        facts,
        durationMs,
        ...(error ? { error } : {}),
      })
    }

    try {
      const response = await fetch(`${SIYUAN_API_BASE_URL}${path.value}`, {
        method: method.value,
        headers,
        body: method.value !== "GET" ? requestBody.value : undefined,
        signal,
      })

      // 卸载或已被新请求取代：丢弃本次结果，避免写入失效状态 / 追加历史
      if (disposed || signal.aborted) {
        if (signal.aborted) {
          reportRequest("cancelled", null, Math.round(performance.now() - startTime))
        }
        return
      }

      responseTime.value = Math.round(performance.now() - startTime)
      statusCode.value = response.status

      const text = await response.text()
      if (disposed || signal.aborted) {
        if (signal.aborted) {
          reportRequest("cancelled", null, Math.round(performance.now() - startTime))
        }
        return
      }

      try {
        responseBody.value = JSON.stringify(JSON.parse(text), null, 2)
      } catch {
        responseBody.value = text
      }

      let success = response.ok
      try {
        const json = JSON.parse(text)
        if (json.code !== undefined)
          success = json.code === 0
      } catch {}

      const nextHistory = await storage.addRecord(createRecord(success, response.status, responseBody.value))
      if (disposed) return
      history.value = nextHistory
      activeTab.value = "response"
      reportRequest(
        success ? "success" : "failed",
        response.status,
        responseTime.value,
        success ? undefined : (i18n.logRequestFailed || i18n.error),
      )
    } catch (err: unknown) {
      // 主动中止（卸载）不算请求失败：静默返回，不写状态、不记历史
      if (signal.aborted) {
        reportRequest("cancelled", null, Math.round(performance.now() - startTime))
        return
      }

      const errMsg = getErrorMessage(err) || "请求失败"
      if (disposed) return
      responseTime.value = Math.round(performance.now() - startTime)
      errorMessage.value = errMsg
      statusCode.value = 0

      const nextHistory = await storage.addRecord(createRecord(false, 0, "", errMsg))
      if (disposed) return
      history.value = nextHistory
      activeTab.value = "response"
      // 网络异常原文可能含 URL/内部细节，日志只写已翻译的安全说明（不写 errMsg）
      reportRequest("failed", null, responseTime.value, i18n.logRequestFailed || i18n.error)
    } finally {
      // 仅当本次请求仍是当前在途请求时才复位，避免覆盖后续请求的 loading
      if (abortController?.signal === signal) abortController = null
      if (!disposed) loading.value = false
    }
  }

  function replayRecord(record: ApiRequestRecord): void {
    method.value = record.method
    path.value = record.path
    requestBody.value = record.requestBody
    customHeaders.value = [...record.headers]
    statusCode.value = record.statusCode
    responseBody.value = record.responseBody
    responseTime.value = record.responseTime
    errorMessage.value = record.errorMessage || ""
    activeTab.value = "response"
  }

  async function clearHistory(): Promise<void> {
    const clearedCount = history.value.length
    const logSpec = {
      module: "apiDebugger" as const,
      action: "history.clear",
      title: i18n.logClearHistory,
    }
    try {
      const saved = await storage.clearHistory()
      history.value = []
      // 清空请求历史只记被清除的条数，不记历史中的请求头/请求体/响应体
      reportOperation(logSpec, {
        outcome: saved ? "success" : "failed",
        ...(saved ? {} : { error: i18n.logClearHistoryFailed || i18n.error }),
        facts: [{ label: i18n.logFactCleared, value: String(clearedCount) }],
      })
    } catch (error) {
      reportOperation(logSpec, {
        outcome: "failed",
        error: i18n.logClearHistoryFailed || i18n.error,
      })
      throw error
    }
  }

  function syntaxHighlight(json: string): string {
    if (!json) return ""
    const pattern = /("(\\u[\da-fA-F]{4}|\\[^u]|[^\\"])*"(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d*)?(?:[eE][+-]?\d+)?)/g
    let result = ""
    let lastIndex = 0

    for (const match of json.matchAll(pattern)) {
      const index = match.index ?? 0
      result += escapeHtml(json.slice(lastIndex, index))
      const token = match[0]
      let cls = "json-number"
      if (token.startsWith('"')) {
        cls = token.endsWith(":") ? "json-key" : "json-string"
      } else if (/true|false/.test(token)) {
        cls = "json-boolean"
      } else if (/null/.test(token)) {
        cls = "json-null"
      }
      result += `<span class="${cls}">${escapeHtml(token)}</span>`
      lastIndex = index + token.length
    }

    return result + escapeHtml(json.slice(lastIndex))
  }

  return {
    method,
    path,
    requestBody,
    customHeaders,
    loading,
    activeTab,
    statusCode,
    responseBody,
    responseTime,
    errorMessage,
    history,
    selectEndpoint,
    addHeader,
    removeHeader,
    clearRequest,
    sendRequest,
    replayRecord,
    clearHistory,
    syntaxHighlight,
  }
}
