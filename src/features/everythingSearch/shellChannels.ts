// 兼容转发：回收站能力已上移至 `@/utils/shellChannels`，供多个 feature 共用。
// 保留本文件的导出形状，避免 everythingSearch 内部调用点批量改路径。
export * from "@/utils/shellChannels"
