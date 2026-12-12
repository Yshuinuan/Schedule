import type { Day } from '../../shared/api'
import { isValidDay } from '../../shared/date'

/**
 * 本地日历时间 'YYYY-MM-DDTHH:mm' 的校验与小工具。
 *
 * 约定（数据库规范）：日历时段使用**本地** `YYYY-MM-DDTHH:mm`，按半开区间
 * `[start, end)` 检索/比较；禁止混入秒或 UTC 偏移。跨午夜允许，结束时间可落到次日。
 */

const LOCAL_DATE_TIME_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/

/** 校验是否为合法的本地 `YYYY-MM-DDTHH:mm`（日期真实存在、时分在范围内、无秒/无偏移）。 */
export function isValidLocalDateTime(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const match = LOCAL_DATE_TIME_PATTERN.exec(value)
  if (match === null) return false
  const day = `${match[1]}-${match[2]}-${match[3]}`
  if (!isValidDay(day)) return false
  const hour = Number(match[4])
  const minute = Number(match[5])
  return hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59
}

/** 仅时分 `'HH:mm'`（24 小时制、00:00–23:59；重复日程模板用）。 */
export function isValidHourMinute(value: unknown): value is string {
  return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value)
}

/** 取本地日历时间所在的本地日期（前 10 位）。 */
export function localDayOf(localDateTime: string): Day {
  return localDateTime.slice(0, 10)
}
