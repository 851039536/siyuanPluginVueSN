// 远程映射自愈：`.git/config` 变化后重算项目上的 *Remote 映射，并在映射真的变了时重查推送状态
//
// 背景（用户实际踩过的坑）：映射是 `.git/config` 的派生数据，但只在「编辑弹窗保存 / 远程增删改 /
// 手动刷新」时落库。用户在终端里 `git remote add github ...` 后，卡片推送按钮会一直灰着：
//   - hasAnyRemote 只看映射（-Remote 字段），不看仓库链接；
//   - 状态查询也只对已配置的远程算 ahead/behind ⇒ needsPush=false。
// 表现是最误导的那种：按钮灰、tooltip 还说「没有待推送的提交」，而本地明明有提交。
//
// 为什么不在这里直接读 `git remote -v`：落盘要过项目写锁并在锁内复核路径
// （ProjectStore.refreshRemotes 已实现），这里再实现一遍只会多一份竞态源。
import type { Ref } from "vue"
import type { GitProject } from "../types/storage"
import { PLATFORM_META } from "../types/meta"

/**
 * 同一项目两次远程检测的最小间隔（ms）。
 *
 * 一次 `git remote add` 会连写 `.git/config` 多次（fs.watch 已按 debounce 合并，
 * 但 git 自己的多步写入仍可能跨窗口），这里再用时间窗兜一层，避免同一操作触发多轮
 * `git remote -v`（每次约 250ms 的进程启动费）。
 */
const REMOTE_DETECT_MIN_INTERVAL_MS = 1500

export interface RemoteMappingRefreshDeps {
  /** 只取所需能力：检测与落库统一走 store/manager（含写锁内路径复核与「未变化不写盘」） */
  manager: {
    refreshRemotes: (id: string) => Promise<GitProject | null>
  }
  projects: Ref<GitProject[]>
  /** 只取状态重查（force）：映射变了必须让 ahead/behind 立刻按新远程重算 */
  scheduler: {
    loadPushStatus: (id: string, opts?: { force?: boolean }) => Promise<void>
  }
  /** 当前时间（测试注入用；缺省 Date.now） */
  now?: () => number
}

export function useRemoteMappingRefresh(deps: RemoteMappingRefreshDeps) {
  const now = deps.now ?? (() => Date.now())
  /** 每项目最近一次触发探测的时间（节流） */
  const lastDetectedAt = new Map<string, number>()
  /** 正在探测的项目（同一项目不并发发 `git remote -v`） */
  const inFlight = new Set<string>()

  /**
   * 重算并落库远程映射；映射真的变化时强制重查推送状态。
   *
   * 只有映射变化才重查状态：`.git/config` 也会因改 user.name / 编辑器等被写，
   * 那些改动不需要多付一次 `for-each-ref`。
   */
  async function refresh(projectId: string): Promise<void> {
    if (inFlight.has(projectId)) {
      return
    }
    const at = now()
    if (at - (lastDetectedAt.get(projectId) ?? 0) < REMOTE_DETECT_MIN_INTERVAL_MS) {
      return
    }
    lastDetectedAt.set(projectId, at)
    inFlight.add(projectId)
    try {
      const updated = await deps.manager.refreshRemotes(projectId)
      if (!updated) {
        return
      }
      const index = deps.projects.value.findIndex((project) => project.id === projectId)
      if (index === -1) {
        return
      }
      const current = deps.projects.value[index]
      const mappingChanged = PLATFORM_META.some((pm) => current[pm.remoteProp] !== updated[pm.remoteProp])
      if (!mappingChanged) {
        return
      }
      // 只替换这一项并换数组引用：与调度器 refreshRemote 的处理一致，
      // 既让卡片拿到新远程名，也不触发全列表外的额外渲染路径
      deps.projects.value[index] = updated
      deps.projects.value = [...deps.projects.value]
      await deps.scheduler.loadPushStatus(projectId, { force: true })
    } catch {
      // 探测/落盘失败（路径失效、写锁超时等）：保持旧映射，
      // 下一次 config 变化、手动刷新或保存会再试；这里不打扰用户
    } finally {
      inFlight.delete(projectId)
    }
  }

  /** 清理节流与在飞记录（探测层 destroy 时调用） */
  function dispose(): void {
    lastDetectedAt.clear()
    inFlight.clear()
  }

  return { refresh, dispose }
}
