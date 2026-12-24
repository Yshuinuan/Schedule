import type { Day, RepeatRuleDto } from './api'
import { addDays, isValidDay } from './date'

/**
 * 重复规则的到期判定（纯函数，用本地日历日，禁止 UTC 偏移）。
 *
 * - daily：`day >= startDay`、`untilDay` 内、`(day - startDay)` 天数差 `% intervalN === 0`；
 * - weekly：以 `startDay` 所在周（周日为周首）为周序锚点，周差 `% intervalN === 0`
 *   且 `day` 的星期在 `weekdays` 内。
 *
 * `weekdays` 与 `Date#getDay()` 一致：**0 = 周日**、1 = 周一 … 6 = 周六。
 */

const MS_PER_DAY = 86_400_000

/** 本地日 0 点的时间戳（用于天数差；本地时区，避免 UTC 偏移串日）。 */
function localMidnight(day: Day): number {
  const year = Number(day.slice(0, 4))
  const month = Number(day.slice(5, 7))
  const date = Number(day.slice(8, 10))
  return new Date(year, month - 1, date).getTime()
}

/** 两个本地日历日之间的整天数差（to - from）。 */
export function dayDiff(from: Day, to: Day): number {
  return Math.round((localMidnight(to) - localMidnight(from)) / MS_PER_DAY)
}

/** 本地日历日的星期：0 = 周日 … 6 = 周六（与 `weekdays` 取值一致）。 */
export function weekdayOf(day: Day): number {
  const year = Number(day.slice(0, 4))
  const month = Number(day.slice(5, 7))
  const date = Number(day.slice(8, 10))
  return new Date(year, month - 1, date).getDay()
}

/** 某规则在某日是否到期（不含 series_skip 屏蔽与「已生成」判断）。 */
export function isSeriesDueOnDay(rule: RepeatRuleDto, day: Day): boolean {
  if (!isValidDay(day)) return false
  if (day < rule.startDay) return false
  if (rule.untilDay !== null && day > rule.untilDay) return false

  if (rule.frequency === 'daily') {
    return dayDiff(rule.startDay, day) % rule.intervalN === 0
  }

  // weekly：startDay 所在周的周日 = 周序锚点。
  const weekAnchor = addDays(rule.startDay, -weekdayOf(rule.startDay))
  const weekDiff = Math.floor(dayDiff(weekAnchor, day) / 7)
  return weekDiff % rule.intervalN === 0 && rule.weekdays.includes(weekdayOf(day))
}

/** 按周期直接前进，略过明确跳过的日期，无需遍历无限日历。 */
export function firstOccurrence(rule: RepeatRuleDto, skipped: ReadonlySet<Day>): Day | null {
  const start = weekdayOf(rule.startDay)
  const offsets = rule.frequency === 'daily' ? [0] : rule.weekdays.map(day => day - start)
  const step = rule.intervalN * (rule.frequency === 'daily' ? 1 : 7)
  for (let cycle = 0; cycle <= skipped.size + 1; cycle++) {
    for (const offset of offsets) {
      const delta = cycle * step + offset
      if (delta < 0) continue
      if (delta > 3652500) return null
      const day = addDays(rule.startDay, delta)
      if (!isValidDay(day) || (rule.untilDay && day > rule.untilDay)) return null
      if (!skipped.has(day)) return day
    }
  }
  return null
}
