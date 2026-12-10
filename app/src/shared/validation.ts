import { z } from 'zod'

import type { AppError, AppErrorCode, Day, Result } from './api'
import { isValidDay } from './date'

/**
 * 统一入参校验入口（校验库：Zod，见 app/README.md）。
 *
 * 主进程 IPC handler 一律先经这里把未知入参收敛成类型安全的值；
 * 任何校验失败都规范化为 `INVALID_INPUT`，不向渲染器泄漏 Zod 内部错误结构。
 */

/** 业务 handler 可用的校验器类型；P1 用它定义各通道入参 schema。 */
export type Validator<T> = z.ZodType<T>

/** 本地日历日（YYYY-MM-DD）校验器。 */
export const daySchema = z.custom<Day>((value) => isValidDay(value), {
  message: '日期必须是 YYYY-MM-DD 格式的本地有效日期',
})

/** 把 Zod 错误压成一句可直接展示的中文原因。 */
export function formatValidationMessage(error: z.ZodError): string {
  const detail = error.issues
    .map((issue) => {
      const path = issue.path.join('.')
      return path.length > 0 ? `${path}：${issue.message}` : issue.message
    })
    .join('；')
  return detail.length > 0 ? detail : '入参格式不合法'
}

/** 构造一个 AppError。 */
export function appError(
  code: AppErrorCode,
  message: string,
  retryable = false,
  conflict?: unknown,
): AppError {
  const error: AppError = { code, message, retryable }
  if (conflict !== undefined) error.conflict = conflict
  return error
}

/** 构造 `INVALID_INPUT`。 */
export function invalidInput(message: string, conflict?: unknown): AppError {
  return appError('INVALID_INPUT', message, false, conflict)
}

/** 运行期判断任意值是否已是 AppError 结构（业务 handler 可直接 throw appError(...)）。 */
export function isAppError(value: unknown): value is AppError {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as Partial<AppError>
  return (
    typeof candidate.code === 'string' &&
    typeof candidate.message === 'string' &&
    typeof candidate.retryable === 'boolean'
  )
}

/** 供业务 handler 抛出的类型化错误；router 会原样转成 `{ ok: false, error }`。 */
export class AppErrorException extends Error {
  readonly appError: AppError

  constructor(error: AppError) {
    super(error.message)
    this.name = 'AppErrorException'
    this.appError = error
  }
}

/** 在业务代码里抛出一个可展示的 AppError。 */
export function throwAppError(
  code: AppErrorCode,
  message: string,
  retryable = false,
  conflict?: unknown,
): never {
  throw new AppErrorException(appError(code, message, retryable, conflict))
}

/** 校验未知入参；成功返回 `{ ok: true, data }`，失败返回 `INVALID_INPUT`。 */
export function parseInput<T>(schema: Validator<T>, input: unknown): Result<T> {
  const parsed = schema.safeParse(input)
  if (parsed.success) return { ok: true, data: parsed.data }
  return { ok: false, error: invalidInput(formatValidationMessage(parsed.error)) }
}

/** 把任意 throw 值收敛成可返回给渲染器的 AppError：已是 AppError 的原样保留，其余为 API_FAILED。 */
export function toAppError(error: unknown): AppError {
  if (isAppError(error)) return error
  if (error instanceof Error) {
    return appError('API_FAILED', error.message.length > 0 ? error.message : '操作失败，请重试', true)
  }
  return appError('API_FAILED', '操作失败，请重试', true)
}
