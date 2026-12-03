// src/features/s3Backup/modules/nativeSyncScope.spec.ts — 思源同步范围过滤规则
import {
  describe,
  expect,
  it,
} from "vitest"
import {
  isIgnoredNativeSyncDir,
  isRelevantNativeSyncFile,
} from "./nativeSyncScope"

describe("isRelevantNativeSyncFile", () => {
  it("普通笔记 / 资源 / 插件存储参与同步", () => {
    expect(isRelevantNativeSyncFile("20210901000000-abc/20210901000001-def.sy")).toBe(true)
    expect(isRelevantNativeSyncFile("assets/图片.png")).toBe(true)
    expect(isRelevantNativeSyncFile("storage/petal/plugin/config.json")).toBe(true)
    expect(isRelevantNativeSyncFile("storage/sort.json")).toBe(true)
  })

  it("同步忽略规则文件本身参与同步", () => {
    expect(isRelevantNativeSyncFile(".siyuan/syncignore")).toBe(true)
  })

  it("视图状态 / 本机配置不参与同步（内核高频写入，计入会永久误报）", () => {
    expect(isRelevantNativeSyncFile("storage/view-state.json")).toBe(false)
    expect(isRelevantNativeSyncFile("storage/view-state-corrupted-1.json")).toBe(false)
    expect(isRelevantNativeSyncFile("storage/local.json")).toBe(false)
    expect(isRelevantNativeSyncFile("storage/recent-doc.json")).toBe(false)
    expect(isRelevantNativeSyncFile("storage/ref-used.json")).toBe(false)
    expect(isRelevantNativeSyncFile(".siyuan/conf.json")).toBe(false)
    expect(isRelevantNativeSyncFile(".siyuan/repo/index")).toBe(false)
  })

  it("隐藏文件 / 临时文件 / 跳过目录内的文件不参与同步", () => {
    expect(isRelevantNativeSyncFile(".hidden.sy")).toBe(false)
    expect(isRelevantNativeSyncFile("notes/.hidden/x.sy")).toBe(false)
    expect(isRelevantNativeSyncFile("assets/a.png.tmp")).toBe(false)
    expect(isRelevantNativeSyncFile("temp/a.sy")).toBe(false)
    expect(isRelevantNativeSyncFile(".recycle/2026/a.sy")).toBe(false)
    expect(isRelevantNativeSyncFile("filesys_status_check/check_consistency")).toBe(false)
  })
})

describe("isIgnoredNativeSyncDir", () => {
  it("跳过临时目录 / 回收站 / 健康检查目录 / 点号目录", () => {
    expect(isIgnoredNativeSyncDir("temp")).toBe(true)
    expect(isIgnoredNativeSyncDir(".recycle")).toBe(true)
    expect(isIgnoredNativeSyncDir("filesys_status_check")).toBe(true)
    expect(isIgnoredNativeSyncDir(".git")).toBe(true)
    expect(isIgnoredNativeSyncDir("notes/.cache")).toBe(true)
  })

  it(".siyuan 根目录需进入一次以识别 syncignore，其子目录全部跳过", () => {
    expect(isIgnoredNativeSyncDir(".siyuan")).toBe(false)
    expect(isIgnoredNativeSyncDir(".siyuan/repo")).toBe(true)
    expect(isIgnoredNativeSyncDir(".siyuan/filesys_status_check")).toBe(true)
  })

  it("普通业务目录继续递归", () => {
    expect(isIgnoredNativeSyncDir("assets")).toBe(false)
    expect(isIgnoredNativeSyncDir("20210901000000-abc")).toBe(false)
    expect(isIgnoredNativeSyncDir("storage/petal")).toBe(false)
  })
})
