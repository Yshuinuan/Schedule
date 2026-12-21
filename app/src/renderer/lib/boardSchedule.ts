/** 白板左侧「今日日程」的纯展示排序：全天日程 → 截止旗标 → 定时日程。 */
import type { CalendarRangeDto, Day, DeadlineDto, FixedEventDto } from '../../shared/api'
import { deadlineDone, deadlineLabel } from './calendar'

export interface BoardScheduleRow {
  key: string
  kind: 'event' | 'deadline'
  title: string
  /** 截止行用「⚑ 截止 · 任务名」；日程行用标题。 */
  text: string
  /** 日程时间：全天为「全天」，定时为「09:00 – 10:00」；截止为空。 */
  timeLabel: string
  allDay: boolean
  done: boolean
  event: FixedEventDto | null
  deadline: DeadlineDto | null
}

function timeLabelOf(event: FixedEventDto): string {
  if (event.allDay || event.startLocal === null || event.endLocal === null) return '全天'
  const start = event.startLocal.slice(11, 16)
  if (event.isPoint) return "◆ " + start
  const end = event.endLocal.slice(11, 16)
  const endDay = event.endLocal.slice(0, 10)
  if (endDay !== event.eventDay) return `${start} – ${endDay.slice(5).replace('-', '/')} ${end}`
  return `${start} – ${end}`
}

/**
 * 把一个**当天闭区间**的 range 映射成左侧日程行。
 * 排序规则固定：全天固定日程（按标题）→ 截止提醒（按标题）→ 定时日程（按 startLocal）。
 */
export function boardScheduleRows(
  range: CalendarRangeDto | null,
  day: Day,
): BoardScheduleRow[] {
  if (range === null) return []
  const events = range.events.filter(
    (event) => event.eventDay === day && !event.cancelled,
  )
  const allDay = events
    .filter((event) => event.allDay)
    .sort((a, b) => a.title.localeCompare(b.title, 'zh-Hans-CN'))
  const deadlines = range.deadlines
    .filter((deadline) => deadline.dueDay === day)
    .sort((a, b) => a.title.localeCompare(b.title, 'zh-Hans-CN'))
  const timed = events
    .filter((event) => !event.allDay)
    .sort((a, b) => (a.startLocal ?? '').localeCompare(b.startLocal ?? ''))

  return [
    ...allDay.map((event) => ({
      key: `event-${event.id}`,
      kind: 'event' as const,
      title: event.title,
      text: event.title,
      timeLabel: '全天',
      allDay: true,
      done: false,
      event,
      deadline: null,
    })),
    ...deadlines.map((deadline) => ({
      key: `deadline-${deadline.itemId}`,
      kind: 'deadline' as const,
      title: deadline.title,
      text: deadlineLabel(deadline),
      timeLabel: '',
      allDay: true,
      done: deadlineDone(deadline),
      event: null,
      deadline,
    })),
    ...timed.map((event) => ({
      key: `event-${event.id}`,
      kind: 'event' as const,
      title: event.title,
      text: event.title,
      timeLabel: timeLabelOf(event),
      allDay: false,
      done: false,
      event,
      deadline: null,
    })),
  ]
}
