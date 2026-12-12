/**
 * 日历纯函数：周/月范围、翻期、事件定位、月格摘要与日程表单校验。
 *
 * 契约口径（P0n）：
 * - `calendar.range({ startDay, endDay })` **两端都含**；周视图传当周七天首尾、月视图传网格首尾；
 * - `allDay=true` 时 `startLocal/endLocal` 为 null；非全天为本地 `YYYY-MM-DDTHH:mm`，半开区间；
 * - `DeadlineDto` 只是 `due_day` 投影，只出现在全天行/月格摘要，**不占时间轴、不参与空闲计算**。
 */
import type { CalendarRangeDto, Day, DeadlineDto, FixedEventDto, SaveEventInput } from '../../shared/api'
import { addDays, isValidDay } from '../../shared/date'

export type CalendarViewMode = 'week' | 'month'

/** 周一打头的星期短名（与视觉「日期与星期直接进表头」一致）。 */
export const WEEKDAY_SHORT = ['一', '二', '三', '四', '五', '六', '日'] as const
const WEEKDAY_FULL = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'] as const

/** 0 = 周一 … 6 = 周日。 */
export function weekdayIndexMonday(day: Day): number {
  const date = new Date(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)))
  return (date.getDay() + 6) % 7
}

/** 所在周的周一。 */
export function startOfWeek(day: Day): Day {
  return addDays(day, -weekdayIndexMonday(day))
}

/** 当周七天（周一→周日）。 */
export function weekDays(day: Day): Day[] {
  const start = startOfWeek(day)
  return Array.from({ length: 7 }, (_, index) => addDays(start, index))
}

export function startOfMonth(day: Day): Day {
  return `${day.slice(0, 7)}-01`
}

export function endOfMonth(day: Day): Day {
  const year = Number(day.slice(0, 4))
  const month = Number(day.slice(5, 7))
  const last = new Date(year, month, 0).getDate()
  return `${day.slice(0, 7)}-${String(last).padStart(2, '0')}`
}

export interface MonthGrid {
  startDay: Day
  endDay: Day
  days: Day[]
}

/** 月视图网格：从 1 号所在周的周一到月末所在周的周日（含溢出周）。 */
export function monthGrid(day: Day): MonthGrid {
  const first = startOfMonth(day)
  const last = endOfMonth(day)
  const startDay = startOfWeek(first)
  const endDay = addDays(startOfWeek(last), 6)
  const days: Day[] = []
  for (let cursor = startDay; cursor <= endDay; cursor = addDays(cursor, 1)) {
    days.push(cursor)
  }
  return { startDay, endDay, days }
}

/** 当前视图一次 range 查询的闭区间（两端都含，调用方不得再减一天）。 */
export function rangeFor(view: CalendarViewMode, anchorDay: Day): { startDay: Day; endDay: Day } {
  if (view === 'week') {
    const days = weekDays(anchorDay)
    return { startDay: days[0] as Day, endDay: days[6] as Day }
  }
  const grid = monthGrid(anchorDay)
  return { startDay: grid.startDay, endDay: grid.endDay }
}

/** 前后翻期：周 ±7 天；月取目标月 1 号作为新锚点。 */
export function shiftPeriod(day: Day, view: CalendarViewMode, delta: -1 | 1): Day {
  if (view === 'week') return addDays(startOfWeek(day), 7 * delta)
  const year = Number(day.slice(0, 4))
  const month = Number(day.slice(5, 7))
  const target = new Date(year, month - 1 + delta, 1)
  return `${target.getFullYear()}-${String(target.getMonth() + 1).padStart(2, '0')}-01`
}

function formatDayShort(day: Day): string {
  return `${Number(day.slice(5, 7))} 月 ${Number(day.slice(8, 10))} 日`
}

/** 期间标题（非导航，仅展示）：周显示起止日，月显示年月。 */
export function periodLabel(day: Day, view: CalendarViewMode): string {
  if (view === 'month') {
    return `${day.slice(0, 4)} 年 ${Number(day.slice(5, 7))} 月`
  }
  const days = weekDays(day)
  const start = days[0] as Day
  const end = days[6] as Day
  if (start.slice(0, 4) !== end.slice(0, 4)) {
    return `${start.slice(0, 4)} 年 ${formatDayShort(start)} – ${end.slice(0, 4)} 年 ${formatDayShort(end)}`
  }
  return `${formatDayShort(start)} – ${formatDayShort(end)}`
}

/** 表头日期文案：`12 月 7 日` + 星期短名由调用方组合。 */
export function headerDateLabel(day: Day): string {
  return formatDayShort(day)
}

export function weekdayFullLabel(day: Day): string {
  return WEEKDAY_FULL[weekdayIndexMonday(day)]
}

/** 周视图日期表头文案：`12 月 7 日`；星期另一行。 */
export function eventTimeLabel(event: FixedEventDto): string {
  if (event.allDay || event.startLocal === null || event.endLocal === null) return '全天'
  return `${event.startLocal.slice(11, 16)} – ${event.endLocal.slice(11, 16)}`
}

function timeToMinutes(local: string): number {
  const hour = Number(local.slice(11, 13))
  const minute = Number(local.slice(14, 16))
  if (!Number.isInteger(hour) || !Number.isInteger(minute)) return NaN
  return hour * 60 + minute
}

export interface WeekEventBlock {
  event: FixedEventDto
  topPercent: number
  heightPercent: number
}

/** 周视图定时日程的纵向定位（相对 0–24 小时轨，半开区间；跨日截到 24:00）。 */
export function weekEventLayout(event: FixedEventDto): WeekEventBlock | null {
  if (event.allDay || event.startLocal === null || event.endLocal === null) return null
  const start = timeToMinutes(event.startLocal)
  let end = timeToMinutes(event.endLocal)
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null
  if (event.endLocal.slice(0, 10) !== event.startLocal.slice(0, 10)) end = 24 * 60
  const clampedStart = Math.min(Math.max(start, 0), 24 * 60)
  const clampedEnd = Math.min(Math.max(end, clampedStart), 24 * 60)
  if (clampedEnd <= clampedStart) return null
  return {
    event,
    topPercent: (clampedStart / (24 * 60)) * 100,
    heightPercent: ((clampedEnd - clampedStart) / (24 * 60)) * 100,
  }
}

/** 按日期分组（保留 order）。 */
export function groupEventsByDay(events: FixedEventDto[]): Map<Day, FixedEventDto[]> {
  const map = new Map<Day, FixedEventDto[]>()
  for (const event of events) {
    if (event.cancelled) continue
    const list = map.get(event.eventDay) ?? []
    list.push(event)
    map.set(event.eventDay, list)
  }
  return map
}

export function groupDeadlinesByDay(deadlines: DeadlineDto[]): Map<Day, DeadlineDto[]> {
  const map = new Map<Day, DeadlineDto[]>()
  for (const deadline of deadlines) {
    const list = map.get(deadline.dueDay) ?? []
    list.push(deadline)
    map.set(deadline.dueDay, list)
  }
  return map
}

/** 截止旗标文字（视觉默认值：`⚑ 截止 · 任务名`）。 */
export function deadlineLabel(deadline: DeadlineDto): string {
  return `⚑ 截止 · ${deadline.title}`
}

export function deadlineDone(deadline: DeadlineDto): boolean {
  return deadline.statusOnDay === 'done'
}

/** 周视图全天行：全天日程 + 截止提醒（两者都不进时间轴）。 */
export function allDayRowEntries(
  events: FixedEventDto[],
  deadlines: DeadlineDto[],
): Array<{ kind: 'event'; event: FixedEventDto } | { kind: 'deadline'; deadline: DeadlineDto }> {
  return [
    ...events.filter((event) => event.allDay && !event.cancelled).map((event) => ({
      kind: 'event' as const,
      event,
    })),
    ...deadlines.map((deadline) => ({ kind: 'deadline' as const, deadline })),
  ]
}

export interface MonthCellItem {
  kind: 'event' | 'deadline'
  key: string
  text: string
  done: boolean
  /** 仅 event 有值：用于点击打开编辑表单。 */
  eventId?: string
}

/** 月格内可见条数上限（视觉未给具体数字，P2j 自定）。 */
export const MONTH_CELL_LIMIT = 3

/** 月格摘要：固定日程标题 + 截止旗标；超过上限返回「另有 N 项」的 N。 */
export function monthCellSummary(
  events: FixedEventDto[],
  deadlines: DeadlineDto[],
  limit: number = MONTH_CELL_LIMIT,
): { items: MonthCellItem[]; overflow: number } {
  const items: MonthCellItem[] = []
  for (const event of events) {
    if (event.cancelled) continue
    items.push({
      kind: 'event',
      key: `event-${event.id}`,
      text: event.allDay ? event.title : `${eventTimeLabel(event)} ${event.title}`,
      done: false,
      eventId: event.id,
    })
  }
  for (const deadline of deadlines) {
    items.push({
      kind: 'deadline',
      key: `deadline-${deadline.itemId}`,
      text: deadlineLabel(deadline),
      done: deadlineDone(deadline),
    })
  }
  const visible = items.slice(0, limit)
  return { items: visible, overflow: Math.max(0, items.length - visible.length) }
}

/** 日历区间数据按日期建索引（供周/月视图共用，避免重复过滤）。 */
export function indexCalendarRange(range: CalendarRangeDto | null): {
  eventsByDay: Map<Day, FixedEventDto[]>
  deadlinesByDay: Map<Day, DeadlineDto[]>
} {
  return {
    eventsByDay: groupEventsByDay(range?.events ?? []),
    deadlinesByDay: groupDeadlinesByDay(range?.deadlines ?? []),
  }
}

export interface EventFormValues {
  title: string
  eventDay: string
  allDay: boolean
  startTime: string
  endTime: string
}

export interface EventFormOptions {
  id?: string
  expectedVersion?: number
}

export interface EventFormResult {
  canSave: boolean
  titleError: string | null
  dayError: string | null
  startError: string | null
  endError: string | null
  input: SaveEventInput | null
}

const TIME_PATTERN = /^(\d{2}):(\d{2})$/

function isValidTime(value: string): boolean {
  const match = TIME_PATTERN.exec(value)
  if (!match) return false
  const hour = Number(match[1])
  const minute = Number(match[2])
  return hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59
}

/** 校验日程表单；`allDay` 时隐藏时分，payload 的 start/end 明确为 null。 */
export function validateEventForm(values: EventFormValues, options: EventFormOptions = {}): EventFormResult {
  const title = values.title.trim()
  let titleError: string | null = null
  if (title.length === 0) titleError = '日程名称不能为空'
  else if (title.length > 200) titleError = `日程名称最多 200 字，当前 ${title.length} 字`

  const eventDay = values.eventDay.trim()
  const dayError = isValidDay(eventDay) ? null : '日期不合法'

  let startError: string | null = null
  let endError: string | null = null
  let startLocal: string | null = null
  let endLocal: string | null = null
  if (!values.allDay) {
    if (!isValidTime(values.startTime)) {
      startError = '开始时间格式应为 HH:mm'
    } else if (!isValidTime(values.endTime)) {
      endError = '结束时间格式应为 HH:mm'
    } else {
      startLocal = `${eventDay}T${values.startTime}`
      endLocal = `${eventDay}T${values.endTime}`
      if (endLocal <= startLocal) endError = '结束时间必须晚于开始时间'
    }
  }

  const canSave =
    titleError === null && dayError === null && startError === null && endError === null
  return {
    canSave,
    titleError,
    dayError,
    startError,
    endError,
    input: canSave
      ? {
          ...(options.id === undefined ? {} : { id: options.id }),
          ...(options.expectedVersion === undefined
            ? {}
            : { expectedVersion: options.expectedVersion }),
          eventDay,
          title,
          allDay: values.allDay,
          startLocal: values.allDay ? null : startLocal,
          endLocal: values.allDay ? null : endLocal,
        }
      : null,
  }
}

/** 编辑既有日程时的表单初值（时间取本地串的 HH:mm）。 */
export function eventFormFromDto(event: FixedEventDto): EventFormValues {
  return {
    title: event.title,
    eventDay: event.eventDay,
    allDay: event.allDay,
    startTime: event.startLocal?.slice(11, 16) ?? '09:00',
    endTime: event.endLocal?.slice(11, 16) ?? '10:00',
  }
}

/** 新建日程的默认表单值：日期取给定日，默认 09:00–10:00 定时。 */
export function defaultEventForm(day: Day): EventFormValues {
  return { title: '', eventDay: day, allDay: false, startTime: '09:00', endTime: '10:00' }
}
