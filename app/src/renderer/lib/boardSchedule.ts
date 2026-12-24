/** 白板左侧「今日日程」的纯展示排序：全天日程与日期截止在前，定时日程、计划和精确截止按时间合排。 */
import type { CalendarRangeDto, Day, DeadlineDto, FixedEventDto } from '../../shared/api'
import { deadlineDone, deadlineLabel, splitBlockByDay } from './calendar'

export interface BoardScheduleRow {
  key: string
  kind: 'event' | 'deadline' | 'plan'
  planItemId?: string
  startTime?: string
  endTime?: string
  title: string
  /** 截止行用「⚑ 截止 · 任务名」；日程行用标题。 */
  text: string
  /** 全天、时间段或单个时刻。仅指定截止日期时留空。 */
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
 * 跨天计划按当前日期截取，全天同类条目按标题排序。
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

  const plans = (range.blocks ?? []).flatMap(splitBlockByDay).filter(part => part.day === day)
  const rows: BoardScheduleRow[] = [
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
      timeLabel: deadline.dueTime ?? '',
      startTime: deadline.dueTime ?? undefined,
      allDay: !deadline.dueTime,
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
      startTime: event.startLocal?.slice(11,16),
      endTime: event.endLocal?.slice(0,10) === day ? event.endLocal.slice(11,16) : '24:00',
      allDay: false,
      done: false,
      event,
      deadline: null,
    })),
    ...plans.map(({block, startLocal, endLocal, endMinutes}) => {
      const title = range.blockTitles?.[block.itemId] || '任务计划'
      const startTime = startLocal.slice(11,16)
      const endTime = endMinutes === 1440 ? '24:00' : endLocal.slice(11,16)
      return {
        key: 'plan-' + block.id, kind: 'plan' as const, title, text: title, planItemId: block.itemId,
        timeLabel: startTime + ' – ' + endTime, startTime, endTime, allDay: false,
        done: false, event: null, deadline: null,
      }
    }),
  ]
  return rows.sort((a,b) => Number(b.allDay) - Number(a.allDay) || (a.startTime ?? '').localeCompare(b.startTime ?? ''))
}
