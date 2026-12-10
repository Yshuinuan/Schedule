import { AppErrorException, appError } from '../../shared/validation'

/**
 * SQLite 错误 → 契约错误码映射。
 *
 * 约定（数据库规范）：
 * - 锁超时（busy_timeout 之外不重试）→ `BUSY` 且 `retryable: true`，提示用户重试；
 * - 约束失败（服务层漏判的非法写入）→ `INVALID_INPUT`，可展示但不重试；
 * - 磁盘 / 文件级失败 → `IO_FAILED`，允许重试；
 * - 其余异常保持原样冒泡，由 IPC router 统一转成 `API_FAILED`。
 */

function readErrorCode(error: unknown): string {
  if (typeof error !== 'object' || error === null) return ''
  const code = (error as { code?: unknown }).code
  return typeof code === 'string' ? code : ''
}

/** 错误信息（用于日志与可展示原因的拼接；不泄漏 SQL 与参数）。 */
export function describeError(error: unknown): string {
  if (error instanceof Error) return error.message.length > 0 ? error.message : error.name
  return String(error)
}

/** 是否为 SQLite 锁竞争（busy / locked）错误。 */
export function isSqliteBusyError(error: unknown): boolean {
  const code = readErrorCode(error)
  return (
    code === 'SQLITE_BUSY' ||
    code.startsWith('SQLITE_BUSY_') ||
    code === 'SQLITE_LOCKED' ||
    code.startsWith('SQLITE_LOCKED_')
  )
}

const IO_ERROR_PREFIXES = [
  'SQLITE_IOERR',
  'SQLITE_CORRUPT',
  'SQLITE_NOTADB',
  'SQLITE_READONLY',
  'SQLITE_FULL',
  'SQLITE_CANTOPEN',
  'SQLITE_PERM',
] as const

/**
 * 把 SQLite 异常转成契约里的 `AppError` 并抛出。
 *
 * 调用方式：`catch (error) { mapSqliteError(error) }`（返回 `never`，不会继续执行）。
 * 未识别的异常原样抛出，不吞错。
 */
export function mapSqliteError(error: unknown): never {
  const code = readErrorCode(error)

  if (isSqliteBusyError(error)) {
    throw new AppErrorException(appError('BUSY', '数据库正忙，请稍后重试', true))
  }

  if (code.startsWith('SQLITE_CONSTRAINT')) {
    throw new AppErrorException(appError('INVALID_INPUT', '数据不满足完整性约束，操作已被拒绝', false))
  }

  if (IO_ERROR_PREFIXES.some((prefix) => code.startsWith(prefix))) {
    throw new AppErrorException(
      appError('IO_FAILED', `读写本地数据库失败，请检查磁盘空间与文件权限后重试（${code}）`, true),
    )
  }

  throw error
}
