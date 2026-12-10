/**
 * 每日白板日期导航的纯函数。
 *
 * 规则（R11、视觉 02 节）：左右三角只在「昨天 / 今天 / 明天」之间切换，
 * 不设「返回今日」按钮；在边界上再按同一方向不改变日期。
 */
import type { Day } from '../../shared/api'
import { addDays } from '../../shared/date'

export interface DayRange {
  yesterday: Day
  today: Day
  tomorrow: Day
}

export function dayRange(today: Day): DayRange {
  return {
    yesterday: addDays(today, -1),
    today,
    tomorrow: addDays(today, 1),
  }
}

/** 把任意日期收进「昨天/今天/明天」；范围外一律落到今天。 */
export function normalizeCurrentDay(current: Day, today: Day): Day {
  const range = dayRange(today)
  if (current === range.yesterday || current === range.today || current === range.tomorrow) {
    return current
  }
  return range.today
}

/** 按方向切换一天；在边界上不越界（昨天再往左仍是昨天，明天再往右仍是明天）。 */
export function stepDay(current: Day, today: Day, delta: -1 | 1): Day {
  const range = dayRange(today)
  const base = normalizeCurrentDay(current, today)
  const next = addDays(base, delta)
  if (delta < 0) return next < range.yesterday ? range.yesterday : next
  return next > range.tomorrow ? range.tomorrow : next
}

/** 该方向是否还能切换（用于三角禁用态）。 */
export function canStep(current: Day, today: Day, delta: -1 | 1): boolean {
  const range = dayRange(today)
  const base = normalizeCurrentDay(current, today)
  return delta < 0 ? base !== range.yesterday : base !== range.tomorrow
}
