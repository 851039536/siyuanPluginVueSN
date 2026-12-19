// 新增项目弹窗对外的提交载荷（本地目录与链接克隆共用同一套父层回调）
import type { ProjectPathExtras } from "./storage"

export type ProjectClonePhase = "cloning" | "adding"

export interface ProjectAddPayload extends ProjectPathExtras {
  name: string
  path: string
  catId: string
}

export interface CloneProjectDraft {
  name: string
  categoryId: string
  parentDir: string
  url: string
}
