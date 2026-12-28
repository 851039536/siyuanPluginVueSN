/**
 * S3 连接测试（临时客户端）
 *
 * 测试连接总是使用一次性 S3Client：不替换、不读取各功能已经应用的共享客户端，
 * 也不触碰运行时状态。共享层只返回结果码，展示文案由调用方注入。
 */
import type { S3Config } from "./types"
import type { S3TestTexts } from "./s3Client"
import { composeS3TestMessage, S3Client } from "./s3Client"

/** 连接测试结果：success 透传共享结果码的 success，message 为调用方 i18n 组装的展示文案 */
export interface S3TestOutcome {
  success: boolean
  message: string
}

/**
 * 用临时客户端测试连接：new S3Client → testConnection → composeS3TestMessage。
 *
 * 意外异常不在此吞掉，由调用方按自身 i18n 与错误处理语义决定
 * （s3Backup 在调用方捕获并追加 testException；s3FileManager 由按钮 finally 复位 loading）。
 */
export async function testS3Connection(
  config: S3Config,
  texts: S3TestTexts,
): Promise<S3TestOutcome> {
  const result = await new S3Client(config).testConnection()
  return {
    success: result.success,
    message: composeS3TestMessage(result, texts),
  }
}
