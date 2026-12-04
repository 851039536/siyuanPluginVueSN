// 对应 NamiDSH packages/cordis/src/logger.ts（MIT）
// 薄日志门面：ctx.logger('name').info(...)。不读取 process.env（插件运行在渲染进程）

export interface Logger {
  (name: string): Logger
  debug: (...args: any[]) => void
  info: (...args: any[]) => void
  warn: (...args: any[]) => void
  error: (...args: any[]) => void
}

const PREFIX = "[AI Agent]"

/** 创建带统一前缀的日志器；子 logger 只用于标注模块名 */
export function createLogger(name = "app"): Logger {
  const logger = ((child: string) => createLogger(child)) as Logger
  logger.debug = (...args: any[]) => console.debug(PREFIX, name, ...args)
  logger.info = (...args: any[]) => console.info(PREFIX, name, ...args)
  logger.warn = (...args: any[]) => console.warn(PREFIX, name, ...args)
  logger.error = (...args: any[]) => console.error(PREFIX, name, ...args)
  return logger
}
