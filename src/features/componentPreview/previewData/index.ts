/**
 * 组件预览清单 — 聚合入口
 * 汇总各分组数据文件，导出主面板遍历渲染的 PREVIEW_GROUPS
 */
import type { PreviewGroup } from "../types"
import {
  buttonPreviewGroups,
} from "./button"
import {
  controlPreviewGroups,
} from "./control"
import {
  colorFieldPreviewGroups,
} from "./colorField"
import {
  checkboxPreviewGroups,
} from "./checkbox"
import {
  confirmDialogPreviewGroups,
} from "./confirmDialog"
import {
  confirmPopupPreviewGroups,
} from "./confirmPopup"
import {
  datePickerPreviewGroups,
} from "./datePicker"
import {
  dialogPreviewGroups,
} from "./dialog"
import {
  displayPreviewGroups,
} from "./display"
import {
  diffViewerPreviewGroups,
} from "./diffViewer"
import {
  dividerPreviewGroups,
} from "./divider"
import {
  drawerPreviewGroups,
} from "./drawer"
import {
  fileUploadPreviewGroups,
} from "./fileUpload"
import {
  focusTrapPreviewGroups,
} from "./focusTrap"
import {
  inputPreviewGroups,
} from "./input"
import {
  inputGroupPreviewGroups,
} from "./inputGroup"
import {
  inplacePreviewGroups,
} from "./inplace"
import {
  listboxPreviewGroups,
} from "./listbox"
import {
  megaMenuPreviewGroups,
} from "./megaMenu"
import {
  messagePreviewGroups,
} from "./message"
import {
  meterGroupPreviewGroups,
} from "./meterGroup"
import {
  paginatorPreviewGroups,
} from "./paginator"
import {
  panelPreviewGroups,
} from "./panel"
import {
  progressBarPreviewGroups,
} from "./progressBar"
import {
  radioButtonPreviewGroups,
} from "./radioButton"
import {
  speedDialPreviewGroups,
} from "./speedDial"
import {
  sidebarPreviewGroups,
} from "./sidebar"
import {
  splitterPreviewGroups,
} from "./splitter"
import {
  tagAvatarPreviewGroups,
} from "./tagAvatar"
import {
  tabsPreviewGroups,
} from "./tabs"
import {
  textareaPreviewGroups,
} from "./textarea"
import {
  timelinePreviewGroups,
} from "./timeline"
import {
  tieredMenuPreviewGroups,
} from "./tieredMenu"
import {
  toastPreviewGroups,
} from "./toast"
import {
  toolbarPreviewGroups,
} from "./toolbar"
import {
  toggleButtonPreviewGroups,
} from "./toggleButton"
import {
  tooltipPreviewGroups,
} from "./tooltip"

/** 全部组件预览分组（按分类数据文件合并，保持稳定顺序） */
export const PREVIEW_GROUPS: PreviewGroup[] = [
  ...buttonPreviewGroups,
  ...inputPreviewGroups,
  ...textareaPreviewGroups,
  ...inputGroupPreviewGroups,
  ...toggleButtonPreviewGroups,
  ...speedDialPreviewGroups,
  ...sidebarPreviewGroups,
  ...splitterPreviewGroups,
  ...paginatorPreviewGroups,
  ...panelPreviewGroups,
  ...controlPreviewGroups,
  ...listboxPreviewGroups,
  ...colorFieldPreviewGroups,
  ...checkboxPreviewGroups,
  ...radioButtonPreviewGroups,
  ...datePickerPreviewGroups,
  ...tagAvatarPreviewGroups,
  ...messagePreviewGroups,
  ...meterGroupPreviewGroups,
  ...progressBarPreviewGroups,
  ...toastPreviewGroups,
  ...timelinePreviewGroups,
  ...tabsPreviewGroups,
  ...toolbarPreviewGroups,
  ...displayPreviewGroups,
  ...diffViewerPreviewGroups,
  ...dividerPreviewGroups,
  ...confirmDialogPreviewGroups,
  ...confirmPopupPreviewGroups,
  ...dialogPreviewGroups,
  ...drawerPreviewGroups,
  ...fileUploadPreviewGroups,
  ...inplacePreviewGroups,
  ...focusTrapPreviewGroups,
  ...megaMenuPreviewGroups,
  ...tieredMenuPreviewGroups,
  ...tooltipPreviewGroups,
]
