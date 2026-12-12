import { randomUUID } from 'node:crypto'

import type { Database as SqliteDatabase } from 'better-sqlite3'

import type {
  CalendarRangeDto,
  Day,
  DeadlineDto,
  FixedEventDto,
  ItemKind,
  SaveEventInput,
  TaskChangeDto,
  TaskStatus,
} from '../../shared/api'
import { addDays, isValidDay } from '../../shared/date'
import { throwAppError } from '../../shared/validation'
import { withImmediateTransaction } from '../db/connection'
import { listChangesForItems } from '../db/repositories/changeRepository'
import {
  deleteFixedEvent,
  findFixedEventById,
  insertFixedEvent,
  listFixedEventsInRange,
  updateFixedEvent,
} from '../db/repositories/eventRepository'
import { listDeadlineItemsInRange, type DeadlineItemRow } from '../db/repositories/itemRepository'
import {
  MAX_BODY_MD_LENGTH,
  MAX_TITLE_LENGTH,
  MIN_TITLE_LENGTH,
} from './itemService'
import { isValidLocalDateTime, localDayOf } from './localDateTime'

/**
 * 日历域服务（阶段 3 波 1）：
 * - `range`：区间**两端都含**（内部按 `[startDay, endDay + 1 天)` 查询）的固定日程 +
 *   `item.due_day` 截止投影；`cancelled=1` 不返回；跨午夜日程按 `event_day` 归属（分段是 UI 的事）。
 *   两条读模型各自批量查询，不逐项 N+1。
 * - `saveEvent`：新建 / 改期共用；改期保留 id 并做 `expectedVersion` 乐观并发。
 * - `deleteEvent`：带版本校验永久删除（单次日程无级联）。
 *
 * 时间边界：`allDay=true` 时起止必须为 null；`allDay=false` 时必填本地
 * `YYYY-MM-DDTHH:mm`，`endLocal > startLocal`（半开区间），且 `eventDay` 必须等于
 * `startLocal` 的日期部分。
 */

/** 截止投影排除归档项的理由：归档项不再参与日历/近期安排，避免已完成归档的任务
 * 长期占着日历上的截止提醒；需要回看时走归档视图。 */

/** 日程说明长度上限（与便签正文同口径）。 */
export const MAX_EVENT_DESCRIPTION_LENGTH = MAX_BODY_MD_LENGTH

function normalizeTitle(raw: unknown): string {
  const title = typeof raw === 'string' ? raw.trim() : ''
  if (title.length < MIN_TITLE_LENGTH) {
    throwAppError('INVALID_INPUT', '日程标题不能为空', false)
  }
  if (title.length > MAX_TITLE_LENGTH) {
    throwAppError('INVALID_INPUT', `日程标题不能超过 ${MAX_TITLE_LENGTH} 个字符`, false)
  }
  return title
}

function normalizeDescription(raw: unknown): string {
  const description = raw ?? ''
  if (typeof description !== 'string') {
    throwAppError('INVALID_INPUT', '日程说明必须是文本', false)
  }
  if (description.length > MAX_EVENT_DESCRIPTION_LENGTH) {
    throwAppError(
      'INVALID_INPUT',
      `日程说明不能超过 ${MAX_EVENT_DESCRIPTION_LENGTH} 个字符`,
      false,
    )
  }
  return description
}

function normalizeEventDay(raw: unknown): Day {
  if (!isValidDay(raw)) {
    throwAppError('INVALID_INPUT', '日程日期必须是合法的本地日期（YYYY-MM-DD）', false)
  }
  return raw
}

function normalizeAllDay(raw: unknown): boolean {
  if (typeof raw !== 'boolean') {
    throwAppError('INVALID_INPUT', '全天标记必须是布尔值', false)
  }
  return raw
}

interface NormalizedTimes {
  readonly startLocal: string | null
  readonly endLocal: string | null
}

/**
 * 校验并归一化起止时间：
 * - 全天：必须无时分（忽略 undefined，显式非 null 值报错）；
 * - 非全天：必填、本地 `YYYY-MM-DDTHH:mm`、`endLocal > startLocal`、开始日期 = eventDay。
 */
function normalizeTimes(
  allDay: boolean,
  startRaw: string | null | undefined,
  endRaw: string | null | undefined,
  eventDay: Day,
): NormalizedTimes {
  if (allDay) {
    if (startRaw != null || endRaw != null) {
      throwAppError('INVALID_INPUT', '全天日程不能带开始/结束时间', false)
    }
    return { startLocal: null, endLocal: null }
  }

  if (startRaw == null || endRaw == null) {
    throwAppError('INVALID_INPUT', '定时日程必须同时填写开始与结束时间', false)
  }
  if (!isValidLocalDateTime(startRaw)) {
    throwAppError(
      'INVALID_INPUT',
      '开始时间必须是合法的本地时间（YYYY-MM-DDTHH:mm，不含秒与时区）',
      false,
    )
  }
  if (!isValidLocalDateTime(endRaw)) {
    throwAppError(
      'INVALID_INPUT',
      '结束时间必须是合法的本地时间（YYYY-MM-DDTHH:mm，不含秒与时区）',
      false,
    )
  }
  if (endRaw <= startRaw) {
    throwAppError('INVALID_INPUT', '结束时间必须晚于开始时间', false)
  }
  if (localDayOf(startRaw) !== eventDay) {
    throwAppError('INVALID_INPUT', '定时日程的日期必须等于开始时间所在的日期', false)
  }
  return { startLocal: startRaw, endLocal: endRaw }
}

function requireEvent(db: SqliteDatabase, eventId: string): FixedEventDto {
  const event = findFixedEventById(db, eventId)
  if (event === null) {
    throwAppError('INVALID_INPUT', '要操作的日程不存在，可能已被删除，请刷新后重试', false)
  }
  return event
}

/**
 * 批量把截止投影补上「该日生效状态」。
 * 一次查全部 item、一次查这些 item 的全部 task_change，再在内存按 (effective_day, seq) 折叠：
 * - 有 `effective_day <= dueDay` 的变更 → 取最后一条的 to_state；
 * - 变更都在 dueDay 之后 → 回退最早一条的 from_state（同 board.get 口径，历史不倒推）；
 * - 从未变更 → 当前 item.status。
 */
function listDeadlines(
  db: SqliteDatabase,
  startDay: Day,
  endDayExclusive: Day,
): DeadlineDto[] {
  const items = listDeadlineItemsInRange(db, startDay, endDayExclusive)
  if (items.length === 0) return []

  const changes = listChangesForItems(
    db,
    items.map((item) => item.id),
  )
  const changesByItem = new Map<string, TaskChangeDto[]>()
  for (const change of changes) {
    const list = changesByItem.get(change.itemId) ?? []
    list.push(change)
    changesByItem.set(change.itemId, list)
  }

  return items.map((item) => ({
    itemId: item.id,
    dueDay: item.dueDay,
    title: item.title,
    kind: item.kind as ItemKind,
    statusOnDay: computeStatusOnDay(item, changesByItem.get(item.id) ?? []),
  }))
}

function computeStatusOnDay(
  item: DeadlineItemRow,
  changes: readonly TaskChangeDto[],
): TaskStatus {
  // changes 已按 (effective_day, seq) 升序。
  let earliest: TaskChangeDto | undefined
  let lastAtOrBefore: TaskChangeDto | undefined
  for (const change of changes) {
    if (earliest === undefined) earliest = change
    if (change.effectiveDay <= item.dueDay) lastAtOrBefore = change
  }
  if (lastAtOrBefore !== undefined) return lastAtOrBefore.toState
  if (earliest !== undefined) return earliest.fromState
  return item.status
}

/** 日历服务对外接口（IPC handler 消费）。 */
export interface CalendarService {
  range(input: { startDay: Day; endDay: Day }): CalendarRangeDto
  saveEvent(input: SaveEventInput): FixedEventDto
  deleteEvent(input: { id: string; expectedVersion: number }): void
}

export interface CalendarServiceDeps {
  readonly db: SqliteDatabase
}

export function createCalendarService({ db }: CalendarServiceDeps): CalendarService {
  return {
    range(input) {
      const startDay = normalizeEventDay(input.startDay)
      const endDay = normalizeEventDay(input.endDay)
      if (startDay > endDay) {
        throwAppError('INVALID_INPUT', '区间开始日不能晚于结束日', false)
      }
      // 两端都含 ⇒ [startDay, endDay + 1 天)。
      const endDayExclusive = addDays(endDay, 1)
      return {
        startDay,
        endDay,
        events: listFixedEventsInRange(db, startDay, endDayExclusive),
        deadlines: listDeadlines(db, startDay, endDayExclusive),
      }
    },

    saveEvent(input) {
      const eventDay = normalizeEventDay(input.eventDay)
      const title = normalizeTitle(input.title)
      const description = normalizeDescription(input.description)
      const allDay = normalizeAllDay(input.allDay)
      const times = normalizeTimes(allDay, input.startLocal, input.endLocal, eventDay)

      return withImmediateTransaction(db, () => {
        if (input.id === undefined) {
          // 新建：单次日程不挂 series，origin_day = event_day。
          return insertFixedEvent(db, {
            id: randomUUID(),
            seriesId: null,
            originDay: eventDay,
            title,
            description,
            eventDay,
            allDay,
            startLocal: times.startLocal,
            endLocal: times.endLocal,
            cancelled: false,
            version: 1,
          })
        }

        if (
          input.expectedVersion === undefined ||
          !Number.isInteger(input.expectedVersion) ||
          input.expectedVersion < 1
        ) {
          throwAppError('INVALID_INPUT', '修改日程必须提供预期版本', false)
        }
        const existing = requireEvent(db, input.id)
        if (existing.version !== input.expectedVersion) {
          throwAppError('STALE_VERSION', '日程已被其他操作修改，请刷新后重试', false, existing)
        }

        // 单次日程改期时 origin_day 跟随 event_day；波 2 的重复实例保留生成键原发生日。
        const originDay = existing.seriesId === null ? eventDay : existing.originDay
        const updatedRows = updateFixedEvent(db, {
          id: existing.id,
          originDay,
          title,
          description,
          eventDay,
          allDay,
          startLocal: times.startLocal,
          endLocal: times.endLocal,
          expectedVersion: existing.version,
        })
        if (updatedRows === 0) {
          const latest = findFixedEventById(db, existing.id)
          throwAppError(
            'STALE_VERSION',
            '日程已被其他操作修改，请刷新后重试',
            false,
            latest ?? undefined,
          )
        }
        const updated = findFixedEventById(db, existing.id)
        if (updated === null) {
          throw new Error('更新日程后未能读回，数据库状态异常')
        }
        return updated
      })
    },

    deleteEvent(input) {
      withImmediateTransaction(db, () => {
        if (!Number.isInteger(input.expectedVersion) || input.expectedVersion < 1) {
          throwAppError('INVALID_INPUT', '删除日程必须提供预期版本', false)
        }
        const existing = requireEvent(db, input.id)
        if (existing.version !== input.expectedVersion) {
          throwAppError('STALE_VERSION', '日程已被其他操作修改，请刷新后重试', false, existing)
        }
        const deletedRows = deleteFixedEvent(db, existing.id, existing.version)
        if (deletedRows === 0) {
          const latest = findFixedEventById(db, existing.id)
          throwAppError(
            'STALE_VERSION',
            '日程已被其他操作修改，请刷新后重试',
            false,
            latest ?? undefined,
          )
        }
      })
    },
  }
}
