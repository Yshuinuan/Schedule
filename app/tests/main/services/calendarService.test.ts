import type { Database as SqliteDatabase } from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { AppError, FixedEventDto } from '../../../src/shared/api'
import { AppErrorException } from '../../../src/shared/validation'
import { createBoardService, type BoardService } from '../../../src/main/services/boardService'
import { createBookService, type BookService } from '../../../src/main/services/bookService'
import {
  createCalendarService,
  type CalendarService,
} from '../../../src/main/services/calendarService'
import { createItemService, type ItemService } from '../../../src/main/services/itemService'
import {
  createItemActivityService,
  type ItemActivityService,
} from '../../../src/main/services/transitionService'
import { createTempDatabase, TEST_DAY, type TempDatabase } from '../helpers/database'

/**
 * 日历域：区间两端含 / 跨午夜归属 / 截止投影（含归档排除）/ 固定日程写命令。
 * 今天 = 2026-12-10。
 */

let temp: TempDatabase
let items: ItemService
let books: BookService
let activity: ItemActivityService
let boards: BoardService
let calendar: CalendarService

beforeEach(async () => {
  temp = await createTempDatabase()
  items = createItemService({ db: temp.db, clock: temp.clock })
  books = createBookService({ db: temp.db, clock: temp.clock })
  activity = createItemActivityService({ db: temp.db, clock: temp.clock })
  boards = createBoardService({ db: temp.db, clock: temp.clock })
  calendar = createCalendarService({ db: temp.db })
})

afterEach(() => {
  temp.cleanup()
})

function captureAppError(call: () => unknown): AppError {
  try {
    call()
  } catch (error) {
    if (error instanceof AppErrorException) return error.appError
    throw error
  }
  throw new Error('期望抛出 AppErrorException，但调用成功')
}

function createAllDayEvent(eventDay: string, title: string): FixedEventDto {
  return calendar.saveEvent({ eventDay, title, allDay: true })
}

function insertRepeatItemWithDueDay(id: string, dueDay: string): void {
  temp.db
    .prepare(
      `INSERT INTO item (id, kind, title, origin_day, due_day)
       VALUES (?, 'repeat', '重复任务实例', ?, ?)`,
    )
    .run(id, TEST_DAY, dueDay)
}

describe('calendar.range：区间与归属', () => {
  it('时间点保存后重新读取仍然是时间点，短时间段保持原样', () => {
    const input = { eventDay: '2026-12-10', title: '截止', allDay: false,
      startLocal: '2026-12-10T12:00', endLocal: '2026-12-10T12:01' }
    const point = calendar.saveEvent({ ...input, isPoint: true })
    const range = calendar.range({ startDay: input.eventDay, endDay: input.eventDay })
    expect(range.events.find(e => e.id === point.id)?.isPoint).toBe(true)
    const duration = calendar.saveEvent({ ...input, id: point.id, expectedVersion: point.version })
    expect(duration.isPoint).toBeFalsy()
  })
  it('两端都含：恰在 startDay 与 endDay 的日程都返回，区间外不返回；空区间返回空', () => {
    const before = createAllDayEvent('2026-12-09', '前一天')
    const start = createAllDayEvent('2026-12-10', '区间首日')
    const middle = createAllDayEvent('2026-12-11', '中间')
    const end = createAllDayEvent('2026-12-12', '区间末日')
    const after = createAllDayEvent('2026-12-13', '后一天')

    const range = calendar.range({ startDay: '2026-12-10', endDay: '2026-12-12' })
    expect(range.startDay).toBe('2026-12-10')
    expect(range.endDay).toBe('2026-12-12')
    expect(range.events.map((event) => event.id)).toEqual([start.id, middle.id, end.id])
    expect(range.events.map((event) => event.id)).not.toContain(before.id)
    expect(range.events.map((event) => event.id)).not.toContain(after.id)

    // 单日区间（startDay === endDay）也含两端。
    expect(
      calendar
        .range({ startDay: '2026-12-10', endDay: '2026-12-10' })
        .events.map((event) => event.id),
    ).toEqual([start.id])

    // 无数据的空区间。
    const empty = calendar.range({ startDay: '2026-11-01', endDay: '2026-11-02' })
    expect(empty.events).toEqual([])
    expect(empty.deadlines).toEqual([])
  })

  it('跨午夜日程按 event_day 归属：只落在开始日那一天', () => {
    const midnight = calendar.saveEvent({
      eventDay: '2026-12-10',
      title: '跨午夜',
      allDay: false,
      startLocal: '2026-12-10T23:00',
      endLocal: '2026-12-11T01:00',
    })
    expect(midnight).toMatchObject({
      eventDay: '2026-12-10',
      startLocal: '2026-12-10T23:00',
      endLocal: '2026-12-11T01:00',
      allDay: false,
    })

    expect(
      calendar
        .range({ startDay: '2026-12-10', endDay: '2026-12-10' })
        .events.map((event) => event.id),
    ).toEqual([midnight.id])
    // 次日区间不再返回它（按 event_day 归属，不按结束时间）。
    expect(calendar.range({ startDay: '2026-12-11', endDay: '2026-12-11' }).events).toEqual([])
  })

  it('cancelled=1 不返回', () => {
    const event = createAllDayEvent('2026-12-10', '取消的日程')
    temp.db.prepare('UPDATE fixed_event SET cancelled = 1 WHERE id = ?').run(event.id)
    expect(calendar.range({ startDay: '2026-12-10', endDay: '2026-12-10' }).events).toEqual([])
  })

  it('非法区间（开始晚于结束 / 非法日期）→ INVALID_INPUT', () => {
    expect(
      captureAppError(() =>
        calendar.range({ startDay: '2026-12-12', endDay: '2026-12-10' }),
      ).code,
    ).toBe('INVALID_INPUT')
    expect(
      captureAppError(() =>
        calendar.range({ startDay: '2026-02-30', endDay: '2026-12-10' }),
      ).code,
    ).toBe('INVALID_INPUT')
  })
})

describe('calendar.range：deadlines 投影', () => {
  it('task/book/repeat 有 due_day 的投影；plain 无；无 due_day 不出现', () => {
    const task = items.createTask({ title: '任务截止', dueDay: '2026-12-10' })
    const book = books.create({ title: '本截止', dueDay: '2026-12-11' })
    insertRepeatItemWithDueDay('repeat-due', '2026-12-12')
    const plain = items.createPlainNote({ bodyMd: '普通便签' })
    temp.db.prepare('UPDATE item SET due_day = ? WHERE id = ?').run('2026-12-10', plain.id)

    const range = calendar.range({ startDay: '2026-12-10', endDay: '2026-12-12' })
    expect(range.deadlines.map((deadline) => deadline.itemId)).toEqual([
      task.id,
      book.id,
      'repeat-due',
    ])
    expect(range.deadlines.map((deadline) => deadline.kind)).toEqual(['task', 'book', 'repeat'])
    expect(range.deadlines.map((deadline) => deadline.dueDay)).toEqual([
      '2026-12-10',
      '2026-12-11',
      '2026-12-12',
    ])
    // plain 即使有 due_day 也不投影。
    expect(range.deadlines.map((deadline) => deadline.itemId)).not.toContain(plain.id)
  })

  it('已完成（自动归档）任务的截止仍投影，statusOnDay=done；未归档对照仍在', () => {
    const activeTask = items.createTask({ title: '未归档任务', dueDay: '2026-12-10' })
    const doneTask = items.createTask({ title: '已完成任务', dueDay: '2026-12-10' })
    activity.transition({
      itemId: doneTask.id,
      target: 'done',
      effectiveDay: TEST_DAY,
      expectedVersion: doneTask.version,
    })
    // 独立任务完成即自动归档（R08）——这正是本补丁要覆盖的场景。
    expect(temp.db.prepare('SELECT archived FROM item WHERE id = ?').get(doneTask.id)).toEqual({
      archived: 1,
    })

    const deadlines = calendar.range({ startDay: '2026-12-10', endDay: '2026-12-10' }).deadlines
    const ids = deadlines.map((deadline) => deadline.itemId)
    expect(ids).toContain(activeTask.id)
    expect(ids).toContain(doneTask.id)
    expect(deadlines.find((deadline) => deadline.itemId === doneTask.id)).toMatchObject({
      itemId: doneTask.id,
      kind: 'task',
      dueDay: '2026-12-10',
      statusOnDay: 'done',
    })
  })

  it('撤销完成后回到 pending：投影仍保留，statusOnDay 按日折叠回到 pending', () => {
    const task = items.createTask({ title: '撤销完成的任务', dueDay: '2026-12-10' })
    const done = activity.transition({
      itemId: task.id,
      target: 'done',
      effectiveDay: TEST_DAY,
      expectedVersion: task.version,
    })
    expect(done.item.archived).toBe(true)

    const undone = activity.transition({
      itemId: task.id,
      target: 'pending',
      effectiveDay: TEST_DAY,
      expectedVersion: done.item.version,
      reason: '撤销完成',
    })
    expect(undone.item.archived).toBe(false)

    const deadline = calendar
      .range({ startDay: '2026-12-10', endDay: '2026-12-10' })
      .deadlines.find((row) => row.itemId === task.id)
    expect(deadline).toMatchObject({ dueDay: '2026-12-10', statusOnDay: 'pending' })
  })

  it('已取消的任务仍投影且 statusOnDay=cancelled（取消不归档）', () => {
    const task = items.createTask({ title: '取消的任务', dueDay: '2026-12-10' })
    activity.transition({
      itemId: task.id,
      target: 'cancelled',
      effectiveDay: TEST_DAY,
      expectedVersion: task.version,
    })
    expect(temp.db.prepare('SELECT archived FROM item WHERE id = ?').get(task.id)).toEqual({
      archived: 0,
    })

    const deadline = calendar
      .range({ startDay: '2026-12-10', endDay: '2026-12-10' })
      .deadlines.find((row) => row.itemId === task.id)
    expect(deadline).toMatchObject({ itemId: task.id, kind: 'task', statusOnDay: 'cancelled' })
  })

  it('归档本（confirmDone）的截止也投影：完成即归档，不按 archived 过滤', () => {
    const archivedBook = books.create({ title: '归档本', dueDay: '2026-12-10' })
    books.confirmDone({
      bookId: archivedBook.id,
      expectedVersion: archivedBook.version,
      confirmedRemaining: 0,
    })
    expect(
      temp.db.prepare('SELECT archived FROM item WHERE id = ?').get(archivedBook.id),
    ).toEqual({ archived: 1 })

    const deadline = calendar
      .range({ startDay: '2026-12-10', endDay: '2026-12-10' })
      .deadlines.find((row) => row.itemId === archivedBook.id)
    expect(deadline).toMatchObject({ itemId: archivedBook.id, kind: 'book', dueDay: '2026-12-10' })
  })

  it('statusOnDay 与 board.get 一致；同本多子任务不重复投影', () => {
    const task = items.createTask({ title: '取消的任务', dueDay: '2026-12-10' })
    boards.place({ day: TEST_DAY, itemId: task.id, x: 0.1, y: 0.1, w: 0.2, h: 0.2 })
    activity.transition({
      itemId: task.id,
      target: 'cancelled',
      effectiveDay: TEST_DAY,
      expectedVersion: task.version,
    })

    const deadline = calendar
      .range({ startDay: '2026-12-10', endDay: '2026-12-10' })
      .deadlines.find((row) => row.itemId === task.id)
    expect(deadline?.statusOnDay).toBe('cancelled')
    expect(boards.get(TEST_DAY).items[0].statusOnDay).toBe('cancelled')
    expect(deadline?.statusOnDay).toBe(boards.get(TEST_DAY).items[0].statusOnDay)

    // 同一本多个子任务：只按本自身 due_day 投影一条，不投影子任务。
    const book = books.create({
      title: '多子任务本',
      dueDay: '2026-12-10',
      children: ['子一', '子二', '子三'],
    })
    const childIds = books.detail(book.id).children.map((child) => child.id)
    const bookDeadlines = calendar
      .range({ startDay: '2026-12-10', endDay: '2026-12-10' })
      .deadlines.filter((row) => row.itemId === book.id)
    expect(bookDeadlines).toHaveLength(1)
    for (const childId of childIds) {
      expect(
        calendar
          .range({ startDay: '2026-12-10', endDay: '2026-12-10' })
          .deadlines.map((row) => row.itemId),
      ).not.toContain(childId)
    }
  })

  it('查询次数固定：deadlines 数量增加不增加查询次数（无 N+1）', () => {
    for (let index = 0; index < 3; index += 1) {
      items.createTask({ title: `截止 ${index}`, dueDay: '2026-12-10' })
    }
    const counting = createCountingDatabase(temp.db)
    const countingCalendar = createCalendarService({ db: counting.db })

    countingCalendar.range({ startDay: '2026-12-10', endDay: '2026-12-10' })
    const countWith3 = counting.prepareCount()

    for (let index = 0; index < 20; index += 1) {
      items.createTask({ title: `追加截止 ${index}`, dueDay: '2026-12-10' })
    }
    countingCalendar.range({ startDay: '2026-12-10', endDay: '2026-12-10' })
    const countWith23 = counting.prepareCount() - countWith3

    expect(countWith3).toBe(countWith23)
    // events 1 + 截止事项 1 + 状态事件批量 1。
    expect(countWith3).toBeLessThanOrEqual(5)
  })
})

describe('calendar.saveEvent：新建 / 改期', () => {
  it('新建全天与定时两态，range 可查到', () => {
    const allDay = calendar.saveEvent({
      eventDay: '2026-12-10',
      title: '  全天会议  ',
      description: '说明',
      allDay: true,
    })
    expect(allDay).toMatchObject({
      title: '全天会议',
      description: '说明',
      eventDay: '2026-12-10',
      originDay: '2026-12-10',
      allDay: true,
      startLocal: null,
      endLocal: null,
      seriesId: null,
      cancelled: false,
      version: 1,
    })

    const timed = calendar.saveEvent({
      eventDay: '2026-12-11',
      title: '定时课',
      allDay: false,
      startLocal: '2026-12-11T09:30',
      endLocal: '2026-12-11T11:00',
    })
    expect(timed).toMatchObject({
      allDay: false,
      startLocal: '2026-12-11T09:30',
      endLocal: '2026-12-11T11:00',
      version: 1,
    })

    const events = calendar.range({ startDay: '2026-12-10', endDay: '2026-12-11' }).events
    expect(events.map((event) => event.id)).toEqual([allDay.id, timed.id])
  })

  it('改期保留 id、version+1、originDay 跟随；旧日期不再返回', () => {
    const created = calendar.saveEvent({
      eventDay: '2026-12-10',
      title: '原日程',
      allDay: false,
      startLocal: '2026-12-10T09:00',
      endLocal: '2026-12-10T10:00',
    })

    const updated = calendar.saveEvent({
      id: created.id,
      expectedVersion: created.version,
      eventDay: '2026-12-11',
      title: '改期后的日程',
      allDay: false,
      startLocal: '2026-12-11T14:00',
      endLocal: '2026-12-11T15:30',
    })

    expect(updated.id).toBe(created.id)
    expect(updated).toMatchObject({
      title: '改期后的日程',
      eventDay: '2026-12-11',
      originDay: '2026-12-11',
      startLocal: '2026-12-11T14:00',
      endLocal: '2026-12-11T15:30',
      version: 2,
    })
    expect(calendar.range({ startDay: '2026-12-10', endDay: '2026-12-10' }).events).toEqual([])
    expect(
      calendar
        .range({ startDay: '2026-12-11', endDay: '2026-12-11' })
        .events.map((event) => event.id),
    ).toEqual([created.id])
  })

  it('版本过期 → STALE_VERSION + conflict 最新 DTO，库未变', () => {
    const created = createAllDayEvent('2026-12-10', '版本日程')
    const error = captureAppError(() =>
      calendar.saveEvent({
        id: created.id,
        expectedVersion: 2,
        eventDay: '2026-12-11',
        title: '不该生效',
        allDay: true,
      }),
    )
    expect(error.code).toBe('STALE_VERSION')
    expect(error.conflict).toMatchObject({ id: created.id, version: 1, eventDay: '2026-12-10' })
    expect(
      temp.db.prepare('SELECT event_day, version FROM fixed_event WHERE id = ?').get(created.id),
    ).toEqual({ event_day: '2026-12-10', version: 1 })
  })

  it('改期缺 expectedVersion / 日程不存在 → INVALID_INPUT', () => {
    const created = createAllDayEvent('2026-12-10', '缺版本')
    expect(
      captureAppError(() =>
        calendar.saveEvent({ id: created.id, eventDay: '2026-12-11', title: 'x', allDay: true }),
      ).code,
    ).toBe('INVALID_INPUT')
    expect(
      captureAppError(() =>
        calendar.saveEvent({
          id: 'missing-event',
          expectedVersion: 1,
          eventDay: '2026-12-10',
          title: 'x',
          allDay: true,
        }),
      ).code,
    ).toBe('INVALID_INPUT')
  })

  it('非法时间/标题入参 → INVALID_INPUT', () => {
    const invalid: Array<() => unknown> = [
      () => calendar.saveEvent({ eventDay: '2026-12-10', title: '', allDay: true }),
      () => calendar.saveEvent({ eventDay: '2026-12-10', title: '任'.repeat(201), allDay: true }),
      () =>
        calendar.saveEvent({
          eventDay: '2026-12-10',
          title: 'x',
          allDay: true,
          startLocal: '2026-12-10T09:00',
        }),
      () => calendar.saveEvent({ eventDay: '2026-12-10', title: 'x', allDay: false }),
      () =>
        calendar.saveEvent({
          eventDay: '2026-12-10',
          title: 'x',
          allDay: false,
          startLocal: '2026-12-10T10:00',
          endLocal: '2026-12-10T10:00',
        }),
      () =>
        calendar.saveEvent({
          eventDay: '2026-12-10',
          title: 'x',
          allDay: false,
          startLocal: '2026-12-11T09:00',
          endLocal: '2026-12-11T10:00',
        }),
      () =>
        calendar.saveEvent({
          eventDay: '2026-12-10',
          title: 'x',
          allDay: false,
          startLocal: '2026-12-10T24:00',
          endLocal: '2026-12-11T01:00',
        }),
      () =>
        calendar.saveEvent({
          eventDay: '2026-12-10',
          title: 'x',
          allDay: false,
          startLocal: '2026-12-10T09:00:00',
          endLocal: '2026-12-10T10:00',
        }),
      () => calendar.saveEvent({ eventDay: '2026-02-30', title: 'x', allDay: true }),
    ]
    for (const call of invalid) {
      expect(captureAppError(call).code).toBe('INVALID_INPUT')
    }
    expect(temp.db.prepare('SELECT COUNT(*) AS count FROM fixed_event').get()).toEqual({ count: 0 })
  })
})

describe('calendar.deleteEvent', () => {
  it('删除后 range 不再返回、库中无行；版本过期 → STALE_VERSION', () => {
    const created = createAllDayEvent('2026-12-10', '待删日程')
    calendar.deleteEvent({ id: created.id, expectedVersion: created.version })
    expect(calendar.range({ startDay: '2026-12-10', endDay: '2026-12-10' }).events).toEqual([])
    expect(temp.db.prepare('SELECT COUNT(*) AS count FROM fixed_event').get()).toEqual({ count: 0 })

    const another = createAllDayEvent('2026-12-10', '版本校验')
    const error = captureAppError(() =>
      calendar.deleteEvent({ id: another.id, expectedVersion: 2 }),
    )
    expect(error.code).toBe('STALE_VERSION')
    expect(error.conflict).toMatchObject({ id: another.id, version: 1 })
    expect(temp.db.prepare('SELECT COUNT(*) AS count FROM fixed_event').get()).toEqual({ count: 1 })

    // 已删除的 id 再删 → INVALID_INPUT（不存在）。
    expect(
      captureAppError(() =>
        calendar.deleteEvent({ id: created.id, expectedVersion: 1 }),
      ).code,
    ).toBe('INVALID_INPUT')
  })
})

/** 统计 `db.prepare` 调用次数的代理。 */
function createCountingDatabase(target: SqliteDatabase): {
  db: SqliteDatabase
  prepareCount(): number
} {
  let count = 0
  const proxy = new Proxy(target, {
    get(obj, property) {
      const value = Reflect.get(obj, property, obj)
      if (property === 'prepare' && typeof value === 'function') {
        return (...args: unknown[]) => {
          count += 1
          return (value as (...innerArgs: unknown[]) => unknown).apply(obj, args)
        }
      }
      if (typeof value === 'function') {
        return (value as (...innerArgs: unknown[]) => unknown).bind(obj)
      }
      return value
    },
  }) as SqliteDatabase
  return { db: proxy, prepareCount: () => count }
}
