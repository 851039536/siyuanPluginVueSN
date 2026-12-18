// src/features/s3Backup/utils.spec.ts — 工作区/云端最新备份对比纯函数单元测试
import {
  describe,
  expect,
  it,
} from "vitest"
import { getIconHTML } from "@/utils/iconHelper"
import {
  BackupError,
  DEFAULT_NATIVE_SYNC_REFRESH_MINUTES,
  NATIVE_SYNC_REFRESH_OPTIONS,
  type S3FileInfo,
} from "./types"
import {
  compareLatestWithWorkspace,
  localizeBackupError,
  nativeSyncStatusIconName,
  nativeSyncStatusLabelKey,
  normalizeNativeSyncRefreshMinutes,
  parseBackupTimestamp,
  pickLatestByCreated,
  pickLatestCloudBackup,
  resolveNativeSyncVerdict,
} from "./utils"

/** 构造云端列表条目（只填对比逻辑用到的字段） */
function cloudFile(name: string, key: string, timestamp?: number): S3FileInfo {
  return {
    name,
    key,
    size: 1024,
    lastModified: "",
    timestamp,
  }
}

describe("parseBackupTimestamp", () => {
  it("解析顶层插件备份文件名（data-YYYYMMDD-HHmmss.zip）", () => {
    const expected = new Date(2026, 6, 7, 1, 27, 35).getTime()
    expect(parseBackupTimestamp("data-20260707-012735.zip")).toBe(expected)
  })

  it("解析本地日期子目录条目与云端 key，均取 basename", () => {
    const expected = new Date(2026, 6, 7, 1, 27, 35).getTime()
    expect(parseBackupTimestamp("data-20260707/20260707-012735.zip")).toBe(expected)
    expect(parseBackupTimestamp("siyuan-backup/data-backup/20260707/data-20260707-012735.zip")).toBe(expected)
    expect(parseBackupTimestamp("data-20260707\\20260707-012735.zip")).toBe(expected)
  })

  it("非插件命名返回 null", () => {
    expect(parseBackupTimestamp("manual.zip")).toBeNull()
    expect(parseBackupTimestamp("data-20260707-012735.7z")).toBeNull()
  })

  it("非法日期不依赖 Date 自动进位，直接返回 null", () => {
    expect(parseBackupTimestamp("data-20261340-012735.zip")).toBeNull()
    expect(parseBackupTimestamp("data-20260707-256099.zip")).toBeNull()
  })
})

describe("pickLatestCloudBackup", () => {
  it("按文件名逻辑时间选取最新标准备份", () => {
    const latest = pickLatestCloudBackup([
      cloudFile("data-20260706-010000.zip", "prefix/sub/20260706/data-20260706-010000.zip"),
      cloudFile("data-20260707-020000.zip", "prefix/sub/20260707/data-20260707-020000.zip"),
    ])
    expect(latest?.file.name).toBe("data-20260707-020000.zip")
    expect(latest?.timeSource).toBe("filename")
  })

  it("标准备份优先于手工命名对象，避免上传时间压过备份时间", () => {
    const latest = pickLatestCloudBackup([
      cloudFile("data-20260706-010000.zip", "prefix/sub/data-20260706-010000.zip", 1000),
      cloudFile("manual.zip", "prefix/sub/manual.zip", Date.now()),
    ])
    expect(latest?.file.name).toBe("data-20260706-010000.zip")
    expect(latest?.timeSource).toBe("filename")
  })

  it("全部无法解析文件名时回退对象上传时间", () => {
    const latest = pickLatestCloudBackup([
      cloudFile("older.zip", "prefix/sub/older.zip", 100),
      cloudFile("manual.zip", "prefix/sub/manual.zip", 200),
    ])
    expect(latest?.file.name).toBe("manual.zip")
    expect(latest?.timeSource).toBe("upload")
  })

  it("无可用时间戳时返回 null", () => {
    expect(pickLatestCloudBackup([cloudFile("manual.zip", "prefix/sub/manual.zip")])).toBeNull()
  })
})

describe("pickLatestByCreated", () => {
  it("按 created 取最大条目", () => {
    const latest = pickLatestByCreated([
      {
        id: "a",
        created: 100,
      },
      {
        id: "b",
        created: 300,
      },
      {
        id: "c",
        created: 200,
      },
    ])
    expect(latest?.id).toBe("b")
  })

  it("跳过时间缺失或非正的条目", () => {
    const latest = pickLatestByCreated([
      { id: "missing" },
      {
        id: "zero",
        created: 0,
      },
      {
        id: "valid",
        created: 1,
      },
    ])
    expect(latest?.id).toBe("valid")
  })

  it("全部无效时返回 null", () => {
    expect(pickLatestByCreated([{ id: "missing" }, {
      id: "zero",
      created: 0,
    }])).toBeNull()
  })
})

describe("compareLatestWithWorkspace", () => {
  it("云端无备份时优先报告 noCloudBackup", () => {
    expect(compareLatestWithWorkspace({
      workspaceMtime: 100,
      cloudTimestamp: null,
    })).toBe("noCloudBackup")
  })

  it("工作区无数据文件时报告 emptyWorkspace", () => {
    expect(compareLatestWithWorkspace({
      workspaceMtime: null,
      cloudTimestamp: 100,
    })).toBe("emptyWorkspace")
  })

  it("工作区修改晚于云端备份时报告 workspaceNewer", () => {
    expect(compareLatestWithWorkspace({
      workspaceMtime: 101,
      cloudTimestamp: 100,
    })).toBe("workspaceNewer")
  })

  it("工作区修改不晚于云端备份时报告 cloudUpToDate", () => {
    expect(compareLatestWithWorkspace({
      workspaceMtime: 100,
      cloudTimestamp: 100,
    })).toBe("cloudUpToDate")
    expect(compareLatestWithWorkspace({
      workspaceMtime: 99,
      cloudTimestamp: 100,
    })).toBe("cloudUpToDate")
  })
})

describe("nativeSyncStatusLabelKey", () => {
  it("十一种结论各自映射到状态栏短文案键", () => {
    const cases: [Parameters<typeof nativeSyncStatusLabelKey>[0], string][] = [
      ["workspaceNewer", "nativeSyncStatusWorkspaceNewer"],
      ["cloudNewer", "nativeSyncStatusCloudNewer"],
      ["bothChanged", "nativeSyncStatusBothChanged"],
      ["cloudUpToDate", "nativeSyncStatusCloudUpToDate"],
      ["syncing", "nativeSyncStatusSyncing"],
      ["syncFailed", "nativeSyncStatusSyncFailed"],
      ["noCloudSnapshot", "nativeSyncStatusNoCloudSnapshot"],
      ["emptyWorkspace", "nativeSyncStatusEmptyWorkspace"],
      ["notS3", "nativeSyncStatusNotS3"],
      ["notConfigured", "nativeSyncStatusNotConfigured"],
      ["failed", "nativeSyncStatusFailed"],
    ]
    for (const [status, key] of cases) {
      expect(nativeSyncStatusLabelKey(status)).toBe(key)
    }
  })

  it("未检查（null）回落到 unknown 键", () => {
    expect(nativeSyncStatusLabelKey(null)).toBe("nativeSyncStatusUnknown")
  })
})

describe("nativeSyncStatusIconName", () => {
  it("每种结论都有专用图标（形状区分类别，不靠文字）", () => {
    expect(nativeSyncStatusIconName("cloudUpToDate")).toBe("mdi:cloud-check")
    expect(nativeSyncStatusIconName("workspaceNewer")).toBe("mdi:cloud-upload")
    expect(nativeSyncStatusIconName("cloudNewer")).toBe("mdi:cloud-download")
    expect(nativeSyncStatusIconName("bothChanged")).toBe("mdi:cloud-sync")
    expect(nativeSyncStatusIconName("syncing")).toBe("mdi:cloud-sync-outline")
    expect(nativeSyncStatusIconName("syncFailed")).toBe("mdi:cloud-alert")
    expect(nativeSyncStatusIconName("noCloudSnapshot")).toBe("mdi:cloud-question")
    expect(nativeSyncStatusIconName("emptyWorkspace")).toBe("mdi:cloud-off-outline")
    expect(nativeSyncStatusIconName("notS3")).toBe("mdi:cloud-off-outline")
    expect(nativeSyncStatusIconName("notConfigured")).toBe("mdi:cloud-off-outline")
    expect(nativeSyncStatusIconName("failed")).toBe("mdi:alert-circle")
  })

  it("未检查用空心云（与「无快照」的问号区分开）", () => {
    expect(nativeSyncStatusIconName(null)).toBe("mdi:cloud-outline")
  })

  it("只返回 mdi 集合名（getIconHTML 仅支持离线 mdi）", () => {
    const statuses = [
      "cloudUpToDate",
      "workspaceNewer",
      "cloudNewer",
      "bothChanged",
      "syncing",
      "syncFailed",
      "noCloudSnapshot",
      "emptyWorkspace",
      "notS3",
      "notConfigured",
      "failed",
      null,
    ] as const
    for (const status of statuses) {
      expect(nativeSyncStatusIconName(status).startsWith("mdi:")).toBe(true)
    }
  })

  it("每个图标名都能在离线 mdi 集合里解析出 SVG（防图标名拼错导致状态栏空白）", () => {
    const statuses = [
      "cloudUpToDate",
      "workspaceNewer",
      "cloudNewer",
      "bothChanged",
      "syncing",
      "syncFailed",
      "noCloudSnapshot",
      "emptyWorkspace",
      "notS3",
      "notConfigured",
      "failed",
      null,
    ] as const
    for (const status of statuses) {
      const html = getIconHTML(nativeSyncStatusIconName(status), 16)
      expect(html.startsWith("<svg")).toBe(true)
      expect(html).toContain("<path")
    }
  })
})

describe("resolveNativeSyncVerdict", () => {
  const local = {
    id: "local-1",
    created: 2000,
  }
  const cloud = {
    id: "cloud-1",
    created: 1000,
  }

  it("本地与云端快照 ID 相同 → 已同步（不看修改时间）", () => {
    expect(resolveNativeSyncVerdict({
      localSnapshot: local,
      cloudSnapshot: local,
      localChanged: false,
      lastSyncedAt: 500,
      // 即使 mtime 比快照新，快照 ID 一致也应以快照为准（时钟偏差场景）
      workspaceMtime: 9000,
      emptyWorkspace: false,
    })).toEqual({
      status: "cloudUpToDate",
      basis: "snapshot",
    })
  })

  it("快照 ID 相同但 checkSnapshot 发现未入库编辑 → 本地待上传", () => {
    expect(resolveNativeSyncVerdict({
      localSnapshot: local,
      cloudSnapshot: local,
      localChanged: true,
      lastSyncedAt: 500,
      workspaceMtime: 9000,
      emptyWorkspace: false,
    })).toEqual({
      status: "workspaceNewer",
      basis: "snapshot",
    })
  })

  it("本地有改动且云端快照更新 → 两端都有修改", () => {
    expect(resolveNativeSyncVerdict({
      localSnapshot: local,
      cloudSnapshot: {
        id: "cloud-2",
        created: 3000,
      },
      localChanged: true,
      // 本机上次成功同步在 1500，云端快照 3000 晚于它 → 云端也产生了新内容
      lastSyncedAt: 1500,
      workspaceMtime: 9000,
      emptyWorkspace: false,
    })).toEqual({
      status: "bothChanged",
      basis: "snapshot",
    })
  })

  it("本地有改动但云端不更新 → 本地待上传", () => {
    expect(resolveNativeSyncVerdict({
      localSnapshot: local,
      cloudSnapshot: cloud,
      localChanged: true,
      // 上次同步（3000）晚于云端快照（1000）→ 云端没有新内容
      lastSyncedAt: 3000,
      workspaceMtime: 9000,
      emptyWorkspace: false,
    })).toEqual({
      status: "workspaceNewer",
      basis: "snapshot",
    })
  })

  it("本地干净且云端快照更新 → 云端待下载", () => {
    expect(resolveNativeSyncVerdict({
      localSnapshot: cloud,
      cloudSnapshot: local,
      localChanged: false,
      // 本地快照（1000）早于上次同步（1500）→ 已上传，云端（2000）更新
      lastSyncedAt: 1500,
      workspaceMtime: 1000,
      emptyWorkspace: false,
    })).toEqual({
      status: "cloudNewer",
      basis: "snapshot",
    })
  })

  it("跨设备时钟偏差下，本地干净的结论不受快照时间大小影响", () => {
    expect(resolveNativeSyncVerdict({
      localSnapshot: {
        id: "local-2",
        created: 9000,
      },
      cloudSnapshot: {
        id: "cloud-9",
        created: 2000,
      },
      localChanged: false,
      // 本机时钟领先导致本地快照时间更大，但它已在上次同步（10000）上传过
      lastSyncedAt: 10000,
      workspaceMtime: 1000,
      emptyWorkspace: false,
    })).toEqual({
      status: "cloudNewer",
      basis: "snapshot",
    })
  })

  it("本地干净但本地快照比云端新（上次上传失败）→ 本地待上传", () => {
    expect(resolveNativeSyncVerdict({
      localSnapshot: local,
      cloudSnapshot: cloud,
      localChanged: false,
      // 本地快照（2000）晚于上次同步（1500）→ 上次上传失败，本地待上传
      lastSyncedAt: 1500,
      workspaceMtime: 1000,
      emptyWorkspace: false,
    })).toEqual({
      status: "workspaceNewer",
      basis: "snapshot",
    })
  })

  it("后台刷新未执行 checkSnapshot → 回退修改时间", () => {
    expect(resolveNativeSyncVerdict({
      localSnapshot: local,
      cloudSnapshot: cloud,
      localChanged: null,
      lastSyncedAt: 1500,
      workspaceMtime: 9000,
      emptyWorkspace: false,
    })).toEqual({
      status: "workspaceNewer",
      basis: "mtime",
    })
    expect(resolveNativeSyncVerdict({
      localSnapshot: cloud,
      cloudSnapshot: local,
      localChanged: null,
      lastSyncedAt: 1500,
      workspaceMtime: 1000,
      emptyWorkspace: false,
    })).toEqual({
      status: "cloudNewer",
      basis: "mtime",
    })
  })

  it("空工作区优先于快照结论", () => {
    expect(resolveNativeSyncVerdict({
      localSnapshot: null,
      cloudSnapshot: cloud,
      localChanged: false,
      lastSyncedAt: 1500,
      workspaceMtime: null,
      emptyWorkspace: true,
    })).toEqual({
      status: "emptyWorkspace",
      basis: "snapshot",
    })
  })

  it("删除全部文件时工作区扫描为空，但仍有待同步删除 → 不能报「工作区无数据」", () => {
    expect(resolveNativeSyncVerdict({
      localSnapshot: local,
      cloudSnapshot: cloud,
      localChanged: true,
      lastSyncedAt: 1500,
      workspaceMtime: null,
      emptyWorkspace: true,
    })).toEqual({
      status: "workspaceNewer",
      basis: "snapshot",
    })
  })

  it("云端无快照 → noCloudSnapshot", () => {
    expect(resolveNativeSyncVerdict({
      localSnapshot: local,
      cloudSnapshot: null,
      localChanged: false,
      lastSyncedAt: 1500,
      workspaceMtime: 9000,
      emptyWorkspace: false,
  })).toEqual({
      status: "noCloudSnapshot",
      basis: "snapshot",
    })
  })
})

describe("localizeBackupError", () => {
  const i18n = { errScanDirFailed: "扫描目录失败" }

  it("BackupError 的 i18n 前缀保留，超长 detail 压成一行摘要", () => {
    const out = localizeBackupError(
      new BackupError("scanDirFailed", "x".repeat(500)),
      i18n,
    )
    expect(out.startsWith("扫描目录失败: ")).toBe(true)
    expect(out.endsWith("…")).toBe(true)
    // 200 个摘要字符 + 省略号；不是「前缀 + 200 个 x」的 208 字
    expect(Array.from(out).length).toBe(201)
  })

  it("普通 Error 的整页 HTML 响应只保留标题摘要", () => {
    const html = "<!DOCTYPE html><html><head><title>502 Bad Gateway</title></head><body><h1>502</h1></body></html>"
    expect(localizeBackupError(new Error(html), i18n)).toBe("502 Bad Gateway")
  })
})

describe("normalizeNativeSyncRefreshMinutes", () => {  it("白名单档位原样保留（含 0 = 不自动刷新）", () => {
    for (const value of NATIVE_SYNC_REFRESH_OPTIONS) {
      expect(normalizeNativeSyncRefreshMinutes(value)).toBe(value)
    }
  })

  it("非白名单值回退默认（防旧数据把手改值变成每秒一次检查）", () => {
    const fallback = DEFAULT_NATIVE_SYNC_REFRESH_MINUTES
    expect(normalizeNativeSyncRefreshMinutes(7)).toBe(fallback)
    expect(normalizeNativeSyncRefreshMinutes(-5)).toBe(fallback)
    expect(normalizeNativeSyncRefreshMinutes(0.5)).toBe(fallback)
    expect(normalizeNativeSyncRefreshMinutes(Number.NaN)).toBe(fallback)
    expect(normalizeNativeSyncRefreshMinutes(Number.POSITIVE_INFINITY)).toBe(fallback)
  })

  it("默认档位本身在白名单内（配置默认值不会落到回退分支）", () => {
    expect((NATIVE_SYNC_REFRESH_OPTIONS as readonly number[]).includes(DEFAULT_NATIVE_SYNC_REFRESH_MINUTES)).toBe(true)
  })
})
