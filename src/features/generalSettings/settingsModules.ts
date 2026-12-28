import {
  DEFAULT_CODEBLOCK_SETTINGS,
  DEFAULT_DOC_COUNT_SETTINGS,
  DEFAULT_DOCUMENT_FONT_SETTINGS,
  DEFAULT_HEADING_SETTINGS,
  DEFAULT_HIGHLIGHT_SETTINGS,
  DEFAULT_TABPIN_SETTINGS,
  DEFAULT_TABLE_STYLE_SETTINGS,
  createDefaultListStyleSettings,
  type CodeBlockSettings,
  type DocCountSettings,
  type DocumentFontSettings,
  type GeneralSettingsStorage,
  type HeadingSettings,
  type HighlightSettings,
  type ListStyleSettings,
  type TabPinSettings,
  type TableStyleSettings,
} from "./types/storage"
import { normalizeTabPinBackground as normalizeTabPin } from "./utils/styles"

export type GeneralSettingModuleId =
  | "documentFont"
  | "codeblock"
  | "heading"
  | "listStyle"
  | "tableStyle"
  | "tabPin"
  | "docCount"
  | "highlight"

export interface GeneralSettingValues {
  documentFont: DocumentFontSettings
  codeblock: CodeBlockSettings
  heading: HeadingSettings
  listStyle: ListStyleSettings
  tableStyle: TableStyleSettings
  tabPin: TabPinSettings
  docCount: DocCountSettings
  highlight: HighlightSettings
}

export const GENERAL_SETTING_MODULE_IDS: readonly GeneralSettingModuleId[] = [
  "documentFont",
  "codeblock",
  "heading",
  "listStyle",
  "tableStyle",
  "tabPin",
  "docCount",
  "highlight",
]

/** 通用设置模块与其持久化槽位的唯一映射；读写都从这里查表，不再维护两份 switch。 */
export interface GeneralSettingSlotIO {
  load: () => Promise<unknown>
  save: (value: unknown) => Promise<boolean>
}

export function getGeneralSettingSlots(
  storage: GeneralSettingsStorage,
): Record<GeneralSettingModuleId, GeneralSettingSlotIO> {
  return {
    documentFont: {
      load: () => storage.documentFont.load(),
      save: value => storage.documentFont.save(value as DocumentFontSettings),
    },
    codeblock: {
      load: () => storage.codeblock.load(),
      save: value => storage.codeblock.save(value as CodeBlockSettings),
    },
    heading: {
      load: () => storage.heading.load(),
      save: value => storage.heading.save(value as HeadingSettings),
    },
    listStyle: {
      load: () => storage.listStyle.load(),
      save: value => storage.listStyle.save(value as ListStyleSettings),
    },
    tableStyle: {
      load: () => storage.tableStyle.load(),
      save: value => storage.tableStyle.save(value as TableStyleSettings),
    },
    tabPin: {
      load: () => storage.tabPin.load(),
      save: value => storage.tabPin.save(value as TabPinSettings),
    },
    docCount: {
      load: () => storage.docCount.load(),
      save: value => storage.docCount.save(value as DocCountSettings),
    },
    highlight: {
      load: () => storage.highlight.load(),
      save: value => storage.highlight.save(value as HighlightSettings),
    },
  }
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

function cloneDefaults<T>(value: T): T {
  return structuredClone(value)
}

function numberIn(value: unknown, fallback: number, min = -Infinity, max = Infinity): number {
  const parsed = typeof value === "number" ? value : Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, parsed))
}

/** 存储值进入内存前统一收口；无效枚举和数值回退默认值，避免各面板各写一套兜底。 */
export function normalizeGeneralSetting<K extends GeneralSettingModuleId>(
  id: K,
  raw: unknown,
): GeneralSettingValues[K] {
  const data = record(raw)
  switch (id) {
    case "documentFont":
      return {
        enabled: typeof data.enabled === "boolean"
          ? data.enabled
          : DEFAULT_DOCUMENT_FONT_SETTINGS.enabled,
        letterSpacing: numberIn(data.letterSpacing, DEFAULT_DOCUMENT_FONT_SETTINGS.letterSpacing, -2, 10),
        paragraphSpacing: numberIn(data.paragraphSpacing, DEFAULT_DOCUMENT_FONT_SETTINGS.paragraphSpacing, 0, 64),
      } as GeneralSettingValues[K]
    case "codeblock":
      return {
        style: data.style === "github" || data.style === "mac" ? data.style : "default",
        enabled: typeof data.enabled === "boolean" ? data.enabled : DEFAULT_CODEBLOCK_SETTINGS.enabled,
        enableCollapse: typeof data.enableCollapse === "boolean"
          ? data.enableCollapse
          : DEFAULT_CODEBLOCK_SETTINGS.enableCollapse,
        collapseHeight: numberIn(data.collapseHeight, DEFAULT_CODEBLOCK_SETTINGS.collapseHeight, 80, 4000),
        backgroundColor: typeof data.backgroundColor === "string"
          ? data.backgroundColor
          : DEFAULT_CODEBLOCK_SETTINGS.backgroundColor,
        backgroundColorOpacity: numberIn(
          data.backgroundColorOpacity,
          DEFAULT_CODEBLOCK_SETTINGS.backgroundColorOpacity,
          0,
          1,
        ),
        borderColor: typeof data.borderColor === "string"
          ? data.borderColor
          : DEFAULT_CODEBLOCK_SETTINGS.borderColor,
        borderWidth: numberIn(data.borderWidth, DEFAULT_CODEBLOCK_SETTINGS.borderWidth, 0, 12),
        borderRadius: numberIn(data.borderRadius, DEFAULT_CODEBLOCK_SETTINGS.borderRadius, 0, 32),
        boxShadow: typeof data.boxShadow === "string"
          ? data.boxShadow
          : DEFAULT_CODEBLOCK_SETTINGS.boxShadow,
      } as GeneralSettingValues[K]
    case "heading": {
      const heading = data as Partial<HeadingSettings>
      const colors = record(heading.colors)
      const fontSizes = record(heading.fontSizes)
      const allowedMarkers = ["none", "dots", "emoji", "star", "arrow", "custom"]
      return {
        ...cloneDefaults(DEFAULT_HEADING_SETTINGS),
        ...heading,
        enabled: heading.enabled === true,
        colors: Object.fromEntries(
          Object.entries(DEFAULT_HEADING_SETTINGS.colors).map(([level, fallback]) => [
            level,
            typeof colors[level] === "string" && !/[;{}<>]/.test(colors[level])
              ? colors[level]
              : fallback,
          ]),
        ) as HeadingSettings["colors"],
        fontSizes: Object.fromEntries(
          Object.entries(DEFAULT_HEADING_SETTINGS.fontSizes).map(([level, fallback]) => [
            level,
            numberIn(fontSizes[level], fallback, 8, 96),
          ]),
        ) as unknown as HeadingSettings["fontSizes"],
        levelDisplay: allowedMarkers.includes(String(heading.levelDisplay))
          ? String(heading.levelDisplay)
          : "none",
        customMarkers: Array.from({ length: 6 }, (_, index) =>
          typeof heading.customMarkers?.[index] === "string"
            ? heading.customMarkers[index]
            : DEFAULT_HEADING_SETTINGS.customMarkers[index],
        ),
        titleColor: typeof heading.titleColor === "string" && heading.titleColor
          && !/[;{}<>]/.test(heading.titleColor)
          ? heading.titleColor
          : DEFAULT_HEADING_SETTINGS.titleColor,
        titleFontSize: numberIn(
          heading.titleFontSize,
          DEFAULT_HEADING_SETTINGS.titleFontSize,
          8,
          96,
        ),
      } as GeneralSettingValues[K]
    }
    case "listStyle": {
      const defaults = createDefaultListStyleSettings()
      const list = data as Partial<ListStyleSettings>
      return {
        ...defaults,
        ...list,
        orderedListColors: Array.isArray(list.orderedListColors) ? [...list.orderedListColors] : defaults.orderedListColors,
        unorderedListColors: Array.isArray(list.unorderedListColors) ? [...list.unorderedListColors] : defaults.unorderedListColors,
        symbolSize: numberIn(list.symbolSize, defaults.symbolSize, 0.5, 4),
      } as GeneralSettingValues[K]
    }
    case "tableStyle":
      return {
        ...cloneDefaults(DEFAULT_TABLE_STYLE_SETTINGS),
        ...data,
        borderRadius: numberIn(data.borderRadius, DEFAULT_TABLE_STYLE_SETTINGS.borderRadius, 0, 32),
      } as GeneralSettingValues[K]
    case "tabPin": {
      const tab = data as Partial<TabPinSettings>
      return {
        ...cloneDefaults(DEFAULT_TABPIN_SETTINGS),
        ...tab,
        displayMode: tab.displayMode === "textOnly" ? "textOnly" : "iconAndText",
        backgroundColor: normalizeTabPin(tab.backgroundColor),
      } as GeneralSettingValues[K]
    }
    case "docCount": {
      const doc = data as Partial<DocCountSettings>
      const formats = ["bracket", "square", "plain", "dot"] as const
      return {
        ...cloneDefaults(DEFAULT_DOC_COUNT_SETTINGS),
        ...doc,
        updateInterval: ["1800000", "3600000", "7200000", "14400000"].includes(String(doc.updateInterval))
          ? String(doc.updateInterval)
          : DEFAULT_DOC_COUNT_SETTINGS.updateInterval,
        displayFormat: formats.includes(doc.displayFormat as typeof formats[number])
          ? doc.displayFormat as DocCountSettings["displayFormat"]
          : DEFAULT_DOC_COUNT_SETTINGS.displayFormat,
        opacity: numberIn(doc.opacity, DEFAULT_DOC_COUNT_SETTINGS.opacity, 0, 1),
      } as GeneralSettingValues[K]
    }
    case "highlight": {
      const highlight = data as Partial<HighlightSettings>
      return {
        ...cloneDefaults(DEFAULT_HIGHLIGHT_SETTINGS),
        ...highlight,
        minTextLength: numberIn(highlight.minTextLength, DEFAULT_HIGHLIGHT_SETTINGS.minTextLength, 1, 10000),
        minLetterLength: numberIn(highlight.minLetterLength, DEFAULT_HIGHLIGHT_SETTINGS.minLetterLength, 1, 10000),
        maxTextLength: numberIn(highlight.maxTextLength, DEFAULT_HIGHLIGHT_SETTINGS.maxTextLength, 1, 10000),
        maxLetterLength: numberIn(highlight.maxLetterLength, DEFAULT_HIGHLIGHT_SETTINGS.maxLetterLength, 1, 10000),
        pronunciationSource: highlight.pronunciationSource === "youdao" ? "youdao" : "webSpeech",
      } as GeneralSettingValues[K]
    }
  }
}
