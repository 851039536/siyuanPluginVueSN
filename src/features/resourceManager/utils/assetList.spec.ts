// 资源目录纯函数单测：分类判定、路径归一、目录合并、筛选/排序、统计、虚拟范围、重命名校验。

import type { AssetFileEntry } from "../types"

import {
  describe,
  expect,
  it,
} from "vitest"

import {
  assetExt,
  assetFileName,
  buildAssetItems,
  canonicalAssetPath,
  checkAssetFileName,
  computeColumns,
  computeVirtualRange,
  filterAssets,
  resolveAssetKind,
  sortAssets,
  summarizeByKind,
  totalAssetBytes,
} from "./assetList"

function file(path: string, size = 100, mtime = 1): AssetFileEntry {
  const name = assetFileName(path)
  return {
    path,
    diskPath: path,
    name,
    ext: assetExt(path),
    kind: resolveAssetKind(path),
    size,
    mtime,
  }
}

describe("路径与分类", () => {
  it("归一化编码形态、前导斜杠与 data 前缀", () => {
    expect(canonicalAssetPath("/data/assets/a%20b.png")).toBe("assets/a b.png")
    expect(canonicalAssetPath("assets/a b.png")).toBe("assets/a b.png")
  })

  it("非法百分号编码原样返回而不抛错", () => {
    expect(canonicalAssetPath("assets/100%.png")).toBe("assets/100%.png")
  })

  it("按扩展名归类到 6 大类", () => {
    expect(resolveAssetKind("assets/a.PNG")).toBe("image")
    expect(resolveAssetKind("assets/a.pdf")).toBe("document")
    expect(resolveAssetKind("assets/a.mp3")).toBe("audio")
    expect(resolveAssetKind("assets/a.mp4")).toBe("video")
    expect(resolveAssetKind("assets/a.zip")).toBe("archive")
    expect(resolveAssetKind("assets/a.bin")).toBe("other")
    expect(resolveAssetKind("assets/noext")).toBe("other")
  })

  it("取扩展名时忽略目录中的点", () => {
    expect(assetExt("assets/v1.2/readme")).toBe("")
    expect(assetExt("assets/v1.2/readme.md")).toBe("md")
  })
})

describe("buildAssetItems", () => {
  it("按归一化键合并磁盘文件与引用行", () => {
    const items = buildAssetItems(
      [file("assets/a.png", 10), file("assets/b%20c.jpg", 20)],
      [
        {
          path: "assets/a.png",
          refCount: 2,
          docCount: 1,
        },
        {
          path: "assets/b c.jpg",
          refCount: 1,
          docCount: 1,
        },
      ],
      [],
      true,
    )
    expect(items).toHaveLength(2)
    const a = items.find((item) => item.path === "assets/a.png")
    expect(a?.refCount).toBe(2)
    const b = items.find((item) => item.path === "assets/b%20c.jpg")
    expect(b?.refCount).toBe(1)
  })

  it("仅在索引中出现的路径也保留为占位条目", () => {
    const items = buildAssetItems([], [{
      path: "assets/cloud.png",
      refCount: 3,
      docCount: 2,
    }], null, false)
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      path: "assets/cloud.png",
      size: 0,
      refCount: 3,
      unreferenced: false,
    })
  })

  it("内核未使用集合可用时以集合为准，不可用时退化为引用计数为 0", () => {
    const files = [file("assets/used.png"), file("assets/free.png")]
    const withUnused = buildAssetItems(files, [{
      path: "assets/used.png",
      refCount: 1,
      docCount: 1,
    }], ["assets/free.png"], true)
    expect(withUnused.find((item) => item.path === "assets/free.png")?.unreferenced).toBe(true)
    expect(withUnused.find((item) => item.path === "assets/used.png")?.unreferenced).toBe(false)

    const degraded = buildAssetItems(files, [], null, false)
    expect(degraded.every((item) => item.unreferenced)).toBe(true)
  })

  it("同一资源的多行引用取最大值而非相加（避免编码形态重复计数）", () => {
    const items = buildAssetItems(
      [file("assets/a b.png")],
      [
        {
          path: "assets/a%20b.png",
          refCount: 2,
          docCount: 1,
        },
        {
          path: "assets/a b.png",
          refCount: 2,
          docCount: 1,
        },
      ],
      [],
      true,
    )
    expect(items[0].refCount).toBe(2)
    expect(items[0].docCount).toBe(1)
  })

  it("引用阶段未完成时不把「未知」误标为未引用", () => {
    const items = buildAssetItems([file("assets/a.png")], [], null, false, false)
    expect(items[0].unreferenced).toBe(false)
  })
})

describe("filterAssets", () => {
  const items = buildAssetItems(
    [
      file("assets/images/cat.png", 10),
      file("assets/net/big.png", 2 * 1024 * 1024),
      file("assets/report.pdf", 300),
      file("assets/loop.mp4", 500),
    ],
    [{
      path: "assets/net/big.png",
      refCount: 4,
      docCount: 2,
    }],
    [],
    true,
  )

  it("空关键词与 all 类型返回全部", () => {
    expect(filterAssets(items, {})).toHaveLength(4)
  })

  it("关键词按空格分词并全部命中", () => {
    expect(filterAssets(items, { query: "big png" })).toHaveLength(1)
    expect(filterAssets(items, { query: "big pdf" })).toHaveLength(0)
  })

  it("大类筛选", () => {
    expect(filterAssets(items, { kind: "video" })).toHaveLength(1)
    expect(filterAssets(items, { kind: "image" })).toHaveLength(2)
  })

  it("空分类 key 为待分类视图：排除已归类目录", () => {
    const result = filterAssets(items, {
      categoryKey: "",
      categoryPrefixes: ["assets/images/", "assets/net/"],
    })
    expect(result.map((item) => item.path).sort()).toEqual(["assets/loop.mp4", "assets/report.pdf"])
  })

  it("指定分类只保留该目录前缀", () => {
    const result = filterAssets(items, {
      categoryKey: "images",
      categoryPrefixes: [],
    })
    expect(result).toHaveLength(1)
    expect(result[0].path).toBe("assets/images/cat.png")
  })

  it("大文件与未引用筛选", () => {
    expect(filterAssets(items, { onlyLarge: true })).toHaveLength(1)
    // 内核未使用查询不可用时，未引用退化为「引用计数为 0」
    const degradedItems = buildAssetItems(
      [
        file("assets/images/cat.png", 10),
        file("assets/net/big.png", 2 * 1024 * 1024),
        file("assets/report.pdf", 300),
        file("assets/loop.mp4", 500),
      ],
      [{
        path: "assets/net/big.png",
        refCount: 4,
        docCount: 2,
      }],
      null,
      false,
    )
    expect(filterAssets(degradedItems, { onlyUnreferenced: true })).toHaveLength(3)
  })
})

describe("sortAssets", () => {
  const items = buildAssetItems(
    [
      file("assets/b.png", 10, 2),
      file("assets/a.png", 30, 3),
      file("assets/c.png", 20, 1),
    ],
    [
      {
        path: "assets/a.png",
        refCount: 1,
        docCount: 1,
      },
      {
        path: "assets/b.png",
        refCount: 5,
        docCount: 1,
      },
    ],
    [],
    true,
  )

  it("按体积/引用数/时间双向排序且不修改入参", () => {
    const snapshot = items.map((item) => item.path)
    expect(sortAssets(items, "size", "desc").map((item) => item.name)).toEqual(["a.png", "c.png", "b.png"])
    expect(sortAssets(items, "refCount", "desc").map((item) => item.name)).toEqual(["b.png", "a.png", "c.png"])
    expect(sortAssets(items, "mtime", "asc").map((item) => item.name)).toEqual(["c.png", "b.png", "a.png"])
    expect(items.map((item) => item.path)).toEqual(snapshot)
  })

  it("按名称自然排序（数字段按数值比较）", () => {
    const numbered = buildAssetItems([file("assets/img10.png"), file("assets/img2.png")], [], [], true)
    expect(sortAssets(numbered, "name", "asc").map((item) => item.name)).toEqual(["img2.png", "img10.png"])
  })
})

describe("统计与虚拟范围", () => {
  it("按 6 大类汇总数量与体积", () => {
    const items = buildAssetItems(
      [file("assets/a.png", 10), file("assets/b.png", 20), file("assets/c.pdf", 5)],
      [],
      [],
      true,
    )
    const stats = summarizeByKind(items)
    expect(stats.image).toEqual({
      count: 2,
      bytes: 30,
    })
    expect(stats.document).toEqual({
      count: 1,
      bytes: 5,
    })
    expect(stats.video).toEqual({
      count: 0,
      bytes: 0,
    })
    expect(totalAssetBytes(items)).toBe(35)
  })

  it("列数按最小卡片宽度计算，至少 1 列", () => {
    expect(computeColumns(0, 104, 8)).toBe(1)
    expect(computeColumns(112, 104, 8)).toBe(1)
    expect(computeColumns(224, 104, 8)).toBe(2)
    expect(computeColumns(340, 104, 8)).toBe(3)
  })

  it("虚拟范围覆盖可视行并向上下各扩展 overscan 行", () => {
    const range = computeVirtualRange({
      scrollTop: 200,
      viewportHeight: 300,
      rowHeight: 100,
      columns: 2,
      totalItems: 100,
      overscan: 1,
    })
    // 首个可视行 2 - 1 = 1 → 下标 2；末尾行 2+3+1=6 → 下标 12
    expect(range.startIndex).toBe(2)
    expect(range.endIndex).toBe(12)
    expect(range.offsetY).toBe(100)
    expect(range.totalHeight).toBe(5000)
  })

  it("滚动到底部时范围被夹到有效区间", () => {
    // 10 项 / 2 列 = 5 行，总高 500；视口 200 → 最大滚动 300
    const range = computeVirtualRange({
      scrollTop: 300,
      viewportHeight: 200,
      rowHeight: 100,
      columns: 2,
      totalItems: 10,
      overscan: 2,
    })
    // 首个可视行 3 - 2 = 1 → 下标 2；末行 3+2+2=7 夹到 5 → 下标 10
    expect(range.startIndex).toBe(2)
    expect(range.endIndex).toBe(10)
    expect(range.totalHeight).toBe(500)
  })

  it("空列表返回零范围", () => {
    expect(computeVirtualRange({
      scrollTop: 0,
      viewportHeight: 300,
      rowHeight: 100,
      columns: 2,
      totalItems: 0,
    })).toEqual({
      startIndex: 0,
      endIndex: 0,
      offsetY: 0,
      totalHeight: 0,
    })
  })
})

describe("checkAssetFileName", () => {
  it("拒绝空名与非法字符", () => {
    expect(checkAssetFileName("   ", "assets/a.png")).toEqual({
      ok: false,
      reason: "empty",
    })
    expect(checkAssetFileName("a/b.png", "assets/a.png")).toEqual({
      ok: false,
      reason: "invalidChars",
    })
    expect(checkAssetFileName("a:b.png", "assets/a.png")).toEqual({
      ok: false,
      reason: "invalidChars",
    })
  })

  it("省略扩展名时自动补全", () => {
    expect(checkAssetFileName("hero", "assets/a.png")).toMatchObject({
      ok: true,
      name: "hero.png",
      autoExt: true,
      extChanged: false,
    })
  })

  it("保留扩展名不变时 changed 正确", () => {
    expect(checkAssetFileName("hero.png", "assets/a.png")).toMatchObject({
      changed: true,
      extChanged: false,
    })
    expect(checkAssetFileName("a.png", "assets/a.png")).toMatchObject({ changed: false })
  })

  it("扩展名变化被标记（由 UI 二次确认）", () => {
    expect(checkAssetFileName("a.webp", "assets/a.png")).toMatchObject({
      extChanged: true,
      changed: true,
    })
  })
})
