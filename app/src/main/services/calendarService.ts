import { randomUUID } from 'node:crypto'

import type { Database as SqliteDatabase } from 'better-sqlite3'

import type {
  CalendarRangeDto,
  Day,
  DeadlineDto,
  FixedEventDto,
  ItemKind,
  SaveEventInput,
  SchedulableItemDto,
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
import { listDeadlineItemsInRange, listSchedulableCandidates } from '../db/repositories/itemRepository'
import { listPlanBlocksInTimeRange } from '../db/repositories/planBlockRepository'
import {
  MAX_BODY_MD_LENGTH,
  MAX_TITLE_LENGTH,
  MIN_TITLE_LENGTH,
} from './itemService'
import { isValidLocalDateTime, localDayOf } from './localDateTime'
import { materializeEventSeriesForRange } from './seriesMaterializer'
import { foldStatusOnDay, groupChangesByItem } from './statusFold'

/**
 * 日历域服务（阶段 3 波 1）：
 * - `range`：区间**两端都含**（内部按 `[startDay, endDay + 1 天)` 查询）的固定日程 +
 *   `item.due_day` 截止投影。截止投影**包含已完成（独立任务完成即自动归档）与已取消事项**：
 *   它们仍要占原日期，由 `statusOnDay` 供 UI 显示勾号/标题划线（P1w 修正；
 *   排除 archived 会让完成标记永远看不到）。跨午夜日程按 `event_day` 归属（分段是 UI 的事）。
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
export function normalizeEventTimes(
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
 * 一次查全部 item、一次查这些 item 的全部 task_change，再交给
 * `statusFold.foldStatusOnDay`（与 board.get 完全同一份折叠规则，无第二套实现）。
 */
function listDeadlines(
  db: SqliteDatabase,
  startDay: Day,
  endDayExclusive: Day,
): DeadlineDto[] {
  const items = listDeadlineItemsInRange(db, startDay, endDayExclusive)
  if (items.length === 0) return []

  const changesByItemId = groupChangesByItem(
    listChangesForItems(
      db,
      items.map((item) => item.id),
    ),
  )

  return items.map((item) => ({
    itemId: item.id,
    dueDay: item.dueDay,
    ...(item.dueTime ? { dueTime: item.dueTime } : {}),
    title: item.title,
    kind: item.kind as ItemKind,
    statusOnDay: foldStatusOnDay(
      item.status,
      changesByItemId.get(item.id) ?? [],
      item.dueDay,
    ).statusOnDay,
  }))
}

/** 日历服务对外接口（IPC handler 消费）。 */
export interface CalendarService {
  range(input: { startDay: Day; endDay: Day }): CalendarRangeDto
  saveEvent(input: SaveEventInput): FixedEventDto
  deleteEvent(input: { id: string; expectedVersion: number }): void
  candidates(): SchedulableItemDto[]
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
      // 与读同一事务：先物化区间内到期的重复日程实例（幂等），再读 events/deadlines/blocks。
      return withImmediateTransaction(db, () => {
        materializeEventSeriesForRange(db, startDay, endDay)
        // 两端都含 ⇒ [startDay, endDay + 1 天)。
        const endDayExclusive = addDays(endDay, 1)
        // 块按实际时间交集查：区间 = [startDay 00:00, endDay+1 00:00)；跨日块两天都命中。
        const rangeStartLocal = `${startDay}T00:00`
        const rangeEndLocal = `${endDayExclusive}T00:00`
        const blocks = listPlanBlocksInTimeRange(db, rangeStartLocal, rangeEndLocal)
        const titles = blocks.length ? db.prepare(
          'SELECT id, title FROM item WHERE id IN (SELECT value FROM json_each(?))',
        ).all(JSON.stringify([...new Set(blocks.map(block => block.itemId))])) as {id: string; title: string}[] : []
        return {
          startDay,
          endDay,
          events: listFixedEventsInRange(db, startDay, endDayExclusive),
          deadlines: listDeadlines(db, startDay, endDayExclusive),
          blocks,
          ...(titles.length ? { blockTitles: Object.fromEntries(titles.map(row => [row.id, row.title])) } : {}),
        }
      })
    },

    candidates() {
      // 全库未归档可排期项（task/child/repeat），不受「今天板上」限制。
      return listSchedulableCandidates(db)
    },

    saveEvent(input) {
      const eventDay = normalizeEventDay(input.eventDay)
      const title = normalizeTitle(input.title)
      const description = normalizeDescription(input.description)
      const allDay = normalizeAllDay(input.allDay)
      const times = normalizeEventTimes(allDay, input.startLocal, input.endLocal, eventDay)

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
            isPoint: !allDay && input.isPoint === true,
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
        if (existing.course && (allDay || input.isPoint)) {
          throwAppError('INVALID_INPUT', '课程必须有上课和下课时间')
        }
        const updatedRows = updateFixedEvent(db, {
          course: existing.course ? input.course ?? existing.course : undefined,
          id: existing.id,
          originDay,
          title,
          description,
          eventDay,
          allDay,
          isPoint: !allDay && input.isPoint === true,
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
      // R23：只删日程自身；event_note 关联行由迁移层 ON DELETE CASCADE 清理，
      // **联建便签（item）永不随日程删除**。UI 在删除前用 event.linkedNotes 查数量提示。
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
