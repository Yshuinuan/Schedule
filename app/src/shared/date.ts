import type { Day } from './api'

/**
 * 日期纯函数。
 *
 * 约定：`Day` 是本地日历日（YYYY-MM-DD），全程使用本地时区的年月日字段，
 * 禁止 `toISOString()` / UTC 偏移，避免跨时区或夏令时导致「串日」。
 */

const DAY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/

/** 校验字符串是否为合法的本地日历日；类型守卫，可把 unknown 收窄成 Day。 */
export function isValidDay(value: unknown): value is Day {
  if (typeof value !== 'string') return false
  const match = DAY_PATTERN.exec(value)
  if (!match) return false
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (month < 1 || month > 12 || day < 1) return false
  // 回读本地 Date，拒绝 2026-02-30 这类「格式合法但日期不存在」的输入。
  const probe = new Date(year, month - 1, day)
  return probe.getFullYear() === year && probe.getMonth() === month - 1 && probe.getDate() === day
}

function formatLocalDay(date: Date): Day {
  const year = String(date.getFullYear()).padStart(4, '0')
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

/** 取某个时刻所在本地日历日。 */
export function todayOf(date: Date): Day {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    throw new RangeError('todayOf 需要一个有效的 Date')
  }
  return formatLocalDay(date)
}

/** 在给定本地日历日上加减天数（n 可为负）；跨月、跨年、闰年按本地日历计算。 */
export function addDays(day: Day, n: number): Day {
  if (!isValidDay(day)) throw new RangeError(`addDays 收到非法日期：${String(day)}`)
  if (!Number.isInteger(n)) throw new RangeError(`addDays 收到非整数天数：${String(n)}`)
  const year = Number(day.slice(0, 4))
  const month = Number(day.slice(5, 7))
  const dayOfMonth = Number(day.slice(8, 10))
  return formatLocalDay(new Date(year, month - 1, dayOfMonth + n))
}
