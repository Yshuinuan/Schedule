/**
 * 日历纯函数：周/月范围、翻期、事件定位、月格摘要与日程表单校验。
 *
 * 契约口径（P0n）：
 * - `calendar.range({ startDay, endDay })` **两端都含**；周视图传当周七天首尾、月视图传网格首尾；
 * - `allDay=true` 时 `startLocal/endLocal` 为 null；非全天为本地 `YYYY-MM-DDTHH:mm`，半开区间；
 * - `DeadlineDto` 只是 `due_day` 投影，含时刻时在周时间轴显示，否则显示在全天行，**不占时间轴、不参与空闲计算**。
 */
import type {
  BlockOverlapDto,
  CalendarRangeDto,
  Day,
  DeadlineDto,
  FixedEventDto,
  PlanBlockDto,
  SaveEventInput,
} from '../../shared/api'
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
  if (event.isPoint) return `◆ ${event.startLocal.slice(11, 16)}`
  return `${event.startLocal.slice(11, 16)} – ${event.endLocal.slice(11, 16)}`
}

function timeToMinutes(local: string): number {
  const hour = Number(local.slice(11, 13))
  const minute = Number(local.slice(14, 16))
  if (!Number.isInteger(hour) || !Number.isInteger(minute)) return NaN
  return hour * 60 + minute
}

export interface TimedLayout {
  lane?: number
  laneCount?: number
  topPercent: number
  heightPercent: number
}

/** 周视图定时日程的纵向定位（相对 0–24 小时轨，半开区间；跨日截到 24:00）。 */
export interface WeekEventBlock extends TimedLayout { event: FixedEventDto }
export interface WeekDeadlineBlock extends TimedLayout { deadline: DeadlineDto }
export function weekDeadlines(deadlines: DeadlineDto[]): WeekDeadlineBlock[] {
  return deadlines.flatMap(deadline => {
    if (!deadline.dueTime) return []
    const [hour, minute] = deadline.dueTime.split(':').map(Number)
    return [{ deadline, topPercent: (hour * 60 + minute) / 14.4, heightPercent: 1 / 14.4 }]
  })
}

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

// 一组相交日程按最早可用列排开，结束时刻等于下一项开始时可复用同列。
export function layoutConcurrent<T extends TimedLayout>(blocks: T[]): (T & TimedLayout)[] {
  const sorted = [...blocks].sort((a, b) => a.topPercent - b.topPercent)
  const ends: number[] = []
  let from = 0
  function finish(until: number) {
    for (let i = from; i < until; i++) sorted[i].laneCount = ends.length
    ends.length = 0
    from = until
  }
  sorted.forEach((item, index) => {
    const start = Math.round(item.topPercent * 14.4)
    if (ends.every(end => end <= start)) finish(index)
    const free = ends.findIndex(end => end <= start)
    item.lane = free === -1 ? ends.length : free
    ends[item.lane] = start + Math.round(item.heightPercent * 14.4)
  })
  finish(sorted.length)
  return sorted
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
    ...deadlines.filter(deadline => !deadline.dueTime).map((deadline) => ({ kind: 'deadline' as const, deadline })),
  ]
}

export interface MonthCellItem {
  kind: 'event' | 'deadline'
  key: string
  text: string
  done: boolean
  /** 仅 event 有值：用于点击打开编辑表单。 */
  eventId?: string
  /** 仅 deadline 有值：用于点击打开任务详情。 */
  deadlineItemId?: string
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
      text: (deadline.dueTime ? deadline.dueTime + ' ' : '') + deadlineLabel(deadline),
      done: deadlineDone(deadline),
      deadlineItemId: deadline.itemId,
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
  isPoint?: boolean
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
    } else if (values.isPoint && !dayError) {
      startLocal = eventDay + "T" + values.startTime
      endLocal = addMinutesToLocal(startLocal, 1)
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
          ...(values.isPoint && !values.allDay ? { isPoint: true } : {}),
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
    ...(event.isPoint ? { isPoint: true } : {}),
    startTime: event.startLocal?.slice(11, 16) ?? '09:00',
    endTime: event.endLocal?.slice(11, 16) ?? '10:00',
  }
}

/** 新建日程的默认表单值：日期取给定日，默认 09:00–10:00 定时。 */
export function defaultEventForm(day: Day): EventFormValues {
  return { title: '', eventDay: day, allDay: false, startTime: '09:00', endTime: '10:00' }
}

/* ============================ 弹性时间块（波 2） ============================ */

/** 鼠标拖拽的吸附粒度（分钟）；面板/对话框输入不吸附。 */
export const SNAP_MINUTES = 15
/** 块的最短时长（分钟）。 */
export const MIN_BLOCK_MINUTES = 15

export function localDay(local: string): Day {
  return local.slice(0, 10)
}

/** 本地时间串的当日分钟数（00:00=0 … 23:59=1439）。 */
export function localToDayMinutes(local: string): number {
  return Number(local.slice(11, 13)) * 60 + Number(local.slice(14, 16))
}

/** 当日分钟数 → 本地时间串；1440 表示次日 00:00。 */
export function dayMinutesToLocal(day: Day, minutes: number): string {
  const normalized = Math.max(0, Math.round(minutes))
  if (normalized >= 24 * 60) {
    return `${addDays(day, Math.floor(normalized / 1440))}T${minutesToClock(normalized % 1440)}`
  }
  return `${day}T${minutesToClock(normalized)}`
}

function minutesToClock(minutes: number): string {
  const hour = Math.floor(minutes / 60)
  const minute = Math.round(minutes % 60)
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
}

/** 分钟标签：正常 `HH:mm`；一天末尾显示 `24:00`（跨日分段的裁剪显示）。 */
export function formatMinutesLabel(minutes: number): string {
  if (minutes >= 24 * 60) return '24:00'
  return minutesToClock(minutes)
}

function parseLocalParts(local: string): {
  year: number
  month: number
  date: number
  hour: number
  minute: number
} {
  return {
    year: Number(local.slice(0, 4)),
    month: Number(local.slice(5, 7)),
    date: Number(local.slice(8, 10)),
    hour: Number(local.slice(11, 13)),
    minute: Number(local.slice(14, 16)),
  }
}

function formatDateTime(date: Date): string {
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** 本地时间串 + 分钟（可为负）；跨日自动进位。 */
export function addMinutesToLocal(local: string, delta: number): string {
  const parts = parseLocalParts(local)
  const date = new Date(
    parts.year,
    parts.month - 1,
    parts.date,
    parts.hour,
    parts.minute + Math.round(delta),
  )
  return formatDateTime(date)
}

/** 两个本地时间串的分钟差（end - start，可为负）。 */
export function diffLocalMinutes(startLocal: string, endLocal: string): number {
  const start = parseLocalParts(startLocal)
  const end = parseLocalParts(endLocal)
  const startDate = new Date(start.year, start.month - 1, start.date, start.hour, start.minute)
  const endDate = new Date(end.year, end.month - 1, end.date, end.hour, end.minute)
  return Math.round((endDate.getTime() - startDate.getTime()) / 60000)
}

/** 就近/向下/向上吸附到 15 分钟粒度（容忍浮点误差，避免恰好 15 分钟边界被多吸一格）。 */
export function snapMinutes(
  minutes: number,
  step: number = SNAP_MINUTES,
  mode: 'nearest' | 'floor' | 'ceil' = 'nearest',
): number {
  const epsilon = 1e-6
  const quotient = minutes / step
  const units =
    mode === 'floor'
      ? Math.floor(quotient + epsilon)
      : mode === 'ceil'
        ? Math.ceil(quotient - epsilon)
        : Math.round(quotient)
  return units * step
}

/** 把本地时间串吸附到 15 分钟粒度（只用于鼠标拖拽；面板输入不走这里）。 */
export function snapLocalToStep(
  local: string,
  mode: 'nearest' | 'floor' | 'ceil' = 'nearest',
): string {
  const day = localDay(local)
  const minutes = localToDayMinutes(local)
  const snapped = Math.min(24 * 60, Math.max(0, snapMinutes(minutes, SNAP_MINUTES, mode)))
  return dayMinutesToLocal(day, snapped)
}

/**
 * 分数缩放时，指针与轨道上沿可能分别落在整数和分数像素。
 * 只校正距刻度不足 1 CSS 像素的偏差，其余位置仍按方向向外吸附。
 */
export function minuteAtOffset(offset: number, height: number): number {
  if (height <= 0) return 0
  const minute = Math.min(1440, Math.max(0, offset / height * 1440))
  const tick = snapMinutes(minute)
  return Math.abs(tick - minute) * height / 1440 < 1 ? tick : minute
}

/** 拖选区间吸附：起点向下、终点向上，至少 15 分钟。 */
export function buildSnappedBlockRange(
  day: Day,
  startMinutes: number,
  endMinutes: number,
): { startLocal: string; endLocal: string; startMinutes: number; endMinutes: number } {
  const rawStart = Math.min(startMinutes, endMinutes)
  const rawEnd = Math.max(startMinutes, endMinutes)
  let start = Math.max(0, snapMinutes(rawStart, SNAP_MINUTES, 'floor'))
  let end = Math.min(24 * 60, snapMinutes(rawEnd, SNAP_MINUTES, 'ceil'))
  if (end - start < MIN_BLOCK_MINUTES) end = Math.min(24 * 60, start + SNAP_MINUTES)
  if (end - start < MIN_BLOCK_MINUTES) start = Math.max(0, end - SNAP_MINUTES)
  return {
    startLocal: dayMinutesToLocal(day, start),
    endLocal: dayMinutesToLocal(day, end),
    startMinutes: start,
    endMinutes: end,
  }
}

/** 一次分段的裁剪范围（同一块跨日时每天一段）。 */
export interface LocalRangeSegment {
  day: Day
  startLocal: string
  endLocal: string
  startMinutes: number
  endMinutes: number
  topPercent: number
  heightPercent: number
  startsBefore: boolean
  endsAfter: boolean
}

/** 把任意本地区间按自然日切成若干段（段内按当天实际范围裁剪）。 */
export function splitLocalRangeByDay(startLocal: string, endLocal: string): LocalRangeSegment[] {
  if (endLocal <= startLocal) return []
  const segments: LocalRangeSegment[] = []
  const lastDay = localDay(addMinutesToLocal(endLocal, -1))
  for (let day = localDay(startLocal); day <= lastDay; day = addDays(day, 1)) {
    const dayStart = `${day}T00:00`
    const dayEnd = `${addDays(day, 1)}T00:00`
    const clippedStart = startLocal > dayStart ? startLocal : dayStart
    const clippedEnd = endLocal < dayEnd ? endLocal : dayEnd
    if (clippedEnd <= clippedStart) continue
    const startMinutes = localToDayMinutes(clippedStart)
    let endMinutes = localToDayMinutes(clippedEnd)
    if (clippedEnd === dayEnd) endMinutes = 24 * 60
    segments.push({
      day,
      startLocal: clippedStart,
      endLocal: clippedEnd,
      startMinutes,
      endMinutes,
      topPercent: (startMinutes / (24 * 60)) * 100,
      heightPercent: ((endMinutes - startMinutes) / (24 * 60)) * 100,
      startsBefore: clippedStart !== startLocal,
      endsAfter: clippedEnd !== endLocal,
    })
  }
  return segments
}

/** 弹性块按天切段（跨日块同一 id 在两天各一段）。 */
export interface BlockSegment extends LocalRangeSegment {
  block: PlanBlockDto
}

export function splitBlockByDay(block: PlanBlockDto): BlockSegment[] {
  return splitLocalRangeByDay(block.startLocal, block.endLocal).map((segment) => ({
    ...segment,
    block,
  }))
}

/** 按显示日期分组的块段；同日按开始时间、id 升序。 */
export function blockSegmentsByDay(blocks: PlanBlockDto[], days: Day[]): Map<Day, BlockSegment[]> {
  const allowed = new Set(days)
  const map = new Map<Day, BlockSegment[]>()
  for (const block of blocks) {
    for (const segment of splitBlockByDay(block)) {
      if (!allowed.has(segment.day)) continue
      map.set(segment.day, [...(map.get(segment.day) ?? []), segment])
    }
  }
  for (const [day, list] of map) {
    map.set(
      day,
      [...list].sort((a, b) =>
        a.startMinutes === b.startMinutes
          ? a.block.id < b.block.id
            ? -1
            : 1
          : a.startMinutes - b.startMinutes,
      ),
    )
  }
  return map
}

/** 块时长（跨日按真实分钟差）。 */
export function blockDurationMinutes(block: PlanBlockDto): number {
  return diffLocalMinutes(block.startLocal, block.endLocal)
}

/** 整体平移：起点吸附到 15 分钟，终点按原时长平移。 */
export function shiftBlockByDelta(
  block: PlanBlockDto,
  deltaMinutes: number,
): { startLocal: string; endLocal: string } {
  const duration = blockDurationMinutes(block)
  const startLocal = snapLocalToStep(addMinutesToLocal(block.startLocal, deltaMinutes))
  return { startLocal, endLocal: addMinutesToLocal(startLocal, duration) }
}

/** 只改一个边缘：该边缘吸附到 15 分钟，另一端不动，至少保留 15 分钟。 */
export function moveBlockEdgeByDelta(
  block: PlanBlockDto,
  edge: 'start' | 'end',
  deltaMinutes: number,
): { startLocal: string; endLocal: string } {
  if (edge === 'start') {
    let startLocal = snapLocalToStep(addMinutesToLocal(block.startLocal, deltaMinutes))
    if (diffLocalMinutes(startLocal, block.endLocal) < MIN_BLOCK_MINUTES) {
      startLocal = addMinutesToLocal(block.endLocal, -MIN_BLOCK_MINUTES)
    }
    return { startLocal, endLocal: block.endLocal }
  }
  let endLocal = snapLocalToStep(addMinutesToLocal(block.endLocal, deltaMinutes))
  if (diffLocalMinutes(block.startLocal, endLocal) < MIN_BLOCK_MINUTES) {
    endLocal = addMinutesToLocal(block.startLocal, MIN_BLOCK_MINUTES)
  }
  return { startLocal: block.startLocal, endLocal }
}

/** 冲突文案的区间：同日 `14:00–15:00`；跨日带月日。 */
export function formatOverlapRange(startLocal: string, endLocal: string): string {
  if (localDay(startLocal) === localDay(endLocal)) {
    return `${startLocal.slice(11, 16)}–${endLocal.slice(11, 16)}`
  }
  return `${startLocal.slice(5, 10)} ${startLocal.slice(11, 16)}–${endLocal.slice(5, 10)} ${endLocal.slice(11, 16)}`
}

/** 冲突提示文案：日程 / 时间块两种口径（任务书原文）。 */
export function formatOverlapText(overlap: BlockOverlapDto): string {
  const range = formatOverlapRange(overlap.overlapStartLocal, overlap.overlapEndLocal)
  return overlap.kind === 'event'
    ? `与「${overlap.title}」重叠 ${range}`
    : `与「${overlap.title}」的时间块重叠 ${range}`
}

/** 冲突高亮区域：把交集区间按天切成可定位的块（周视图画斜纹）。 */
export interface OverlapMarker {
  key: string
  day: Day
  topPercent: number
  heightPercent: number
  kind: BlockOverlapDto['kind']
}

export function overlapMarkers(overlaps: BlockOverlapDto[]): OverlapMarker[] {
  const markers: OverlapMarker[] = []
  for (const overlap of overlaps) {
    for (const segment of splitLocalRangeByDay(overlap.overlapStartLocal, overlap.overlapEndLocal)) {
      markers.push({
        key: `${overlap.kind}-${overlap.id}-${segment.day}-${segment.startMinutes}`,
        day: segment.day,
        topPercent: segment.topPercent,
        heightPercent: segment.heightPercent,
        kind: overlap.kind,
      })
    }
  }
  return markers
}

/* ------------------------ 空闲时间（R25，纯前端计算） ------------------------ */

export interface FreeSegment {
  day: Day
  startMinutes: number
  endMinutes: number
  topPercent: number
  heightPercent: number
}

/**
 * 某天 0–24 小时的“空闲区间”= 非全天/未取消固定日程与弹性块（按天切段）的区间并集取补集。
 * - 全天日程与截止提醒不参与；
 * - 端点相接算连续（并集合并），因此不会标记 0 长度的空闲；
 * - 纯计算，不做空闲查找/改排。
 */
export function freeSegmentsForDay(
  events: FixedEventDto[],
  blocks: PlanBlockDto[],
  day: Day,
): FreeSegment[] {
  const busy: Array<{ start: number; end: number }> = []
  for (const event of events) {
    if (event.cancelled || event.allDay) continue
    if (event.isPoint || event.startLocal === null || event.endLocal === null) continue
    for (const segment of splitLocalRangeByDay(event.startLocal, event.endLocal)) {
      if (segment.day === day) busy.push({ start: segment.startMinutes, end: segment.endMinutes })
    }
  }
  for (const segment of blockSegmentsByDay(blocks, [day]).get(day) ?? []) {
    busy.push({ start: segment.startMinutes, end: segment.endMinutes })
  }

  const merged: Array<{ start: number; end: number }> = []
  for (const interval of busy.sort((a, b) => (a.start === b.start ? a.end - b.end : a.start - b.start))) {
    const last = merged[merged.length - 1]
    if (last !== undefined && interval.start <= last.end) {
      last.end = Math.max(last.end, interval.end)
    } else {
      merged.push({ ...interval })
    }
  }

  const segments: FreeSegment[] = []
  let cursor = 0
  for (const interval of merged) {
    if (interval.start > cursor) {
      segments.push(makeFreeSegment(day, cursor, interval.start))
    }
    cursor = Math.max(cursor, interval.end)
  }
  if (cursor < 24 * 60) segments.push(makeFreeSegment(day, cursor, 24 * 60))
  return segments
}

function makeFreeSegment(day: Day, startMinutes: number, endMinutes: number): FreeSegment {
  return {
    day,
    startMinutes,
    endMinutes,
    topPercent: (startMinutes / (24 * 60)) * 100,
    heightPercent: ((endMinutes - startMinutes) / (24 * 60)) * 100,
  }
}
