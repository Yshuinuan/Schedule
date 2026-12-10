/**
 * 白板顶部日期的显示格式。
 *
 * 视觉稿：白板笔手写「12月8日 星期二」；任务书示例：「12 月 10 日 · 周四」。
 * 本轮按任务书示例排版：`12 月 10 日 · 周四`。
 */
import type { Day } from '../../shared/api'

const WEEKDAY_LABELS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const

/** 星期几的中文简称，例如 `周四`。非法日期返回空串。 */
export function weekdayLabel(day: Day): string {
  const year = Number(day.slice(0, 4))
  const month = Number(day.slice(5, 7))
  const date = Number(day.slice(8, 10))
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(date)) return ''
  const probe = new Date(year, month - 1, date)
  if (probe.getFullYear() !== year || probe.getMonth() !== month - 1 || probe.getDate() !== date) {
    return ''
  }
  return WEEKDAY_LABELS[probe.getDay()]
}

/** 顶部日期文本，例如 `12 月 10 日 · 周四`。 */
export function formatBoardDate(day: Day): string {
  if (!day) return ''
  const month = Number(day.slice(5, 7))
  const date = Number(day.slice(8, 10))
  const weekday = weekdayLabel(day)
  if (!weekday) return ''
  return `${month} 月 ${date} 日 · ${weekday}`
}
