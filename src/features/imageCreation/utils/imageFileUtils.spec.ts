// 图片文件纯工具单测：导出 MIME/后缀真源、上传扩展名白名单、工作区上传路径
import {
  describe,
  expect,
  it,
} from "vitest"
import {
  ALLOWED_IMAGE_EXTENSIONS,
  buildImageUploadPath,
  extractFileExtension,
  IMAGE_EXPORT_MIME,
  imageExportExtension,
  isAllowedImageExtension,
} from "./imageFileUtils"

describe("图片导出格式映射（封面与代码图片共用真源）", () => {
  it("MIME 映射覆盖 png / jpeg / webp", () => {
    expect(IMAGE_EXPORT_MIME).toEqual({
      png: "image/png",
      jpeg: "image/jpeg",
      webp: "image/webp",
    })
  })

  it("导出文件后缀把 jpeg 归一为 jpg，其余保持原样", () => {
    expect(imageExportExtension("png")).toBe("png")
    expect(imageExportExtension("jpeg")).toBe("jpg")
    expect(imageExportExtension("webp")).toBe("webp")
  })
})

describe("上传图片扩展名校验", () => {
  it("白名单为 png / jpg / jpeg / webp 四项且无重复", () => {
    expect([...ALLOWED_IMAGE_EXTENSIONS]).toEqual(["png", "jpg", "jpeg", "webp"])
    expect(new Set(ALLOWED_IMAGE_EXTENSIONS).size).toBe(ALLOWED_IMAGE_EXTENSIONS.length)
  })

  it("取扩展名时统一小写，多段文件名只取最后一段", () => {
    expect(extractFileExtension("cover.LOGO.PNG")).toBe("png")
    expect(extractFileExtension("my.bg.JPEG")).toBe("jpeg")
    expect(extractFileExtension("bg.webp")).toBe("webp")
  })

  it("保留旧实现的边界行为：无点名称整串作为结果、空名与尾点得到空串", () => {
    expect(extractFileExtension("withoutDot")).toBe("withoutdot")
    expect(extractFileExtension("")).toBe("")
    expect(extractFileExtension("photo.")).toBe("")
  })

  it("白名单内扩展名通过（大小写不敏感），其余一律拒绝", () => {
    for (const ext of ALLOWED_IMAGE_EXTENSIONS) {
      expect(isAllowedImageExtension(ext), ext).toBe(true)
    }
    expect(isAllowedImageExtension("PNG")).toBe(true)
    for (const ext of ["gif", "svg", "bmp", "avif", "png ", ".png", "withoutdot", ""]) {
      expect(isAllowedImageExtension(ext), ext).toBe(false)
    }
  })
})

describe("图片工作区上传路径", () => {
  it("封面 Logo 路径保持 cover/cover-logo-<timestamp>.<ext>", () => {
    expect(buildImageUploadPath({
      pluginName: "siyuan-plugin-vite-vue-sn",
      folder: "cover",
      fileNamePrefix: "cover-logo",
      extension: "png",
      timestamp: 1700000000000,
    })).toBe("data/storage/petal/siyuan-plugin-vite-vue-sn/cover/cover-logo-1700000000000.png")
  })

  it("代码图片背景图路径保持 codeimage/bg-<timestamp>.<ext>", () => {
    expect(buildImageUploadPath({
      pluginName: "siyuan-plugin-vite-vue-sn",
      folder: "codeimage",
      fileNamePrefix: "bg",
      extension: "jpeg",
      timestamp: 1700000000001,
    })).toBe("data/storage/petal/siyuan-plugin-vite-vue-sn/codeimage/bg-1700000000001.jpeg")
  })
})
