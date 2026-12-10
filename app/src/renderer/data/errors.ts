/**
 * 渲染器侧数据源错误。
 *
 * `ipcDataSource` 把主进程返回的 `Result<T>` 中 `ok: false` 的 `AppError` 解包成
 * 这个类型抛出（不吞错）；store 按 `code` 落成可读提示与恢复动作。`code/message/
 * retryable/conflict` 与 `AppError` 一一对应，渲染器不新增错误码。
 */
import type { AppError, AppErrorCode } from '../../shared/api'

export class BoardDataError extends Error {
  readonly code: AppErrorCode
  readonly retryable: boolean
  readonly conflict: unknown

  constructor(error: AppError) {
    super(error.message)
    this.name = 'BoardDataError'
    this.code = error.code
    this.retryable = error.retryable
    this.conflict = error.conflict
  }
}

export function isBoardDataError(value: unknown): value is BoardDataError {
  return value instanceof BoardDataError
}
