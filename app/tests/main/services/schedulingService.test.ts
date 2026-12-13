import type { Database as SqliteDatabase } from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { AppError } from '../../../src/shared/api'
import { AppErrorException } from '../../../src/shared/validation'
import {
  createArchiveService,
  type ArchiveService,
} from '../../../src/main/services/archiveService'
import { createBookService, type BookService } from '../../../src/main/services/bookService'
import {
  createCalendarService,
  type CalendarService,
} from '../../../src/main/services/calendarService'
import { createItemService, type ItemService } from '../../../src/main/services/itemService'
import {
  createSchedulingService,
  type SchedulingService,
} from '../../../src/main/services/schedulingService'
import {
  createItemActivityService,
  type ItemActivityService,
} from '../../../src/main/services/transitionService'
import { createTempDatabase, TEST_DAY, TEST_DAY_NEXT, TEST_DAY_PREV, type TempDatabase } from '../helpers/database'

/**
 * 弹性时间块：可排期类型 / 跨午夜读模型 / 冲突（正长度、端点相接不算、全天不参与）/
 * R04 不动 item / 版本校验 / range 查询次数固定。
 * 今天 = 2026-12-10。
 */

let temp: TempDatabase
let items: ItemService
let books: BookService
let activity: ItemActivityService
let calendar: CalendarService
let scheduling: SchedulingService
let archive: ArchiveService

beforeEach(async () => {
  temp = await createTempDatabase()
  items = createItemService({ db: temp.db, clock: temp.clock })
  books = createBookService({ db: temp.db, clock: temp.clock })
  activity = createItemActivityService({ db: temp.db, clock: temp.clock })
  calendar = createCalendarService({ db: temp.db })
  scheduling = createSchedulingService({ db: temp.db })
  archive = createArchiveService({ db: temp.db, clock: temp.clock })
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

function createTask(title = '任务'): string {
  return items.createTask({ title }).id
}

function createChild(): { readonly bookId: string; readonly childId: string } {
  const book = books.create({ title: '子任务本', children: ['子任务'] })
  return { bookId: book.id, childId: books.detail(book.id).children[0].id }
}

function createRepeatItem(): string {
  const id = 'repeat-block-item'
  temp.db
    .prepare(
      `INSERT INTO item (id, kind, title, origin_day)
       VALUES (?, 'repeat', '重复任务实例', ?)`,
    )
    .run(id, TEST_DAY)
  return id
}

function createTimedEvent(title: string, startLocal: string, endLocal: string): string {
  return calendar.saveEvent({
    eventDay: startLocal.slice(0, 10),
    title,
    allDay: false,
    startLocal,
    endLocal,
  }).id
}

function blockRow(itemId: string, startLocal: string, endLocal: string) {
  return scheduling.save({ itemId, startLocal, endLocal })
}

describe('block.save：可排期类型与校验', () => {
  it('task/child/repeat 可排期；plain/book/不存在 → INVALID_INPUT', () => {
    const taskId = createTask('可排期任务')
    const taskBlock = blockRow(taskId, '2026-12-10T09:00', '2026-12-10T10:00')
    expect(taskBlock).toMatchObject({
      block: { itemId: taskId, startLocal: '2026-12-10T09:00', endLocal: '2026-12-10T10:00', version: 1 },
      overlaps: [],
    })

    const { childId } = createChild()
    expect(
      blockRow(childId, '2026-12-10T10:00', '2026-12-10T11:00').block.itemId,
    ).toBe(childId)

    const repeatId = createRepeatItem()
    expect(
      blockRow(repeatId, '2026-12-10T11:00', '2026-12-10T12:00').block.itemId,
    ).toBe(repeatId)

    const plain = items.createPlainNote({ bodyMd: '便签不占时间轴' })
    expect(
      captureAppError(() =>
        blockRow(plain.id, '2026-12-10T09:00', '2026-12-10T10:00'),
      ).code,
    ).toBe('INVALID_INPUT')

    const book = books.create({ title: '整本不排期' })
    expect(
      captureAppError(() => blockRow(book.id, '2026-12-10T09:00', '2026-12-10T10:00')).code,
    ).toBe('INVALID_INPUT')

    expect(
      captureAppError(() => blockRow('missing-item', '2026-12-10T09:00', '2026-12-10T10:00'))
        .code,
    ).toBe('INVALID_INPUT')
  })

  it('时间校验：end <= start / 非法本地时间 → INVALID_INPUT', () => {
    const taskId = createTask()
    const invalid: Array<[string, string]> = [
      ['2026-12-10T10:00', '2026-12-10T10:00'],
      ['2026-12-10T11:00', '2026-12-10T10:00'],
      ['2026-12-10T09:00:00', '2026-12-10T10:00'],
      ['2026-12-10T24:00', '2026-12-11T01:00'],
      ['2026-02-30T09:00', '2026-02-30T10:00'],
    ]
    for (const [startLocal, endLocal] of invalid) {
      expect(captureAppError(() => blockRow(taskId, startLocal, endLocal)).code).toBe(
        'INVALID_INPUT',
      )
    }
  })
})

describe('跨午夜块：与区间按实际时间交集命中（两天都返回）', () => {
  it('22:00 → 次日 01:00 的块，在开始日与次日区间都返回，其它日期不返回', () => {
    const taskId = createTask()
    const block = blockRow(taskId, '2026-12-10T22:00', '2026-12-11T01:00').block

    const onStartDay = calendar.range({ startDay: TEST_DAY, endDay: TEST_DAY })
    expect(onStartDay.blocks.map((row) => row.id)).toEqual([block.id])
    const onNextDay = calendar.range({ startDay: TEST_DAY_NEXT, endDay: TEST_DAY_NEXT })
    expect(onNextDay.blocks.map((row) => row.id)).toEqual([block.id])
    // 跨两天的区间只返回一次；不相交的日期为空。
    expect(
      calendar.range({ startDay: TEST_DAY, endDay: TEST_DAY_NEXT }).blocks.map((row) => row.id),
    ).toEqual([block.id])
    expect(calendar.range({ startDay: TEST_DAY_PREV, endDay: TEST_DAY_PREV }).blocks).toEqual([])
    expect(calendar.range({ startDay: '2026-12-12', endDay: '2026-12-12' }).blocks).toEqual([])
  })
})

describe('冲突计算：正长度才算重叠，全天不参与，冲突不阻止保存', () => {
  it('端点相接（15:30 结束 vs 15:30 开始）不算冲突；重叠 1 小时上报且保存成功', () => {
    const taskId = createTask('任务')
    const eventId = createTimedEvent('评审会', '2026-12-10T14:00', '2026-12-10T15:30')

    const touching = blockRow(taskId, '2026-12-10T15:30', '2026-12-10T16:00')
    expect(touching.overlaps).toEqual([])

    const overlapping = blockRow(taskId, '2026-12-10T14:30', '2026-12-10T15:30')
    expect(overlapping.block.version).toBe(1) // 保存成功，冲突不阻止保存
    expect(overlapping.overlaps).toHaveLength(1)
    expect(overlapping.overlaps[0]).toMatchObject({
      kind: 'event',
      id: eventId,
      title: '评审会',
      itemId: null,
      startLocal: '2026-12-10T14:00',
      endLocal: '2026-12-10T15:30',
      overlapStartLocal: '2026-12-10T14:30',
      overlapEndLocal: '2026-12-10T15:30',
    })
  })

  it('全天日程不参与冲突；cancelled=1 的日程也不参与', () => {
    const allDayTaskId = createTask('全天任务')
    calendar.saveEvent({ eventDay: TEST_DAY, title: '全天安排', allDay: true })
    expect(blockRow(allDayTaskId, '2026-12-10T09:00', '2026-12-10T10:00').overlaps).toEqual([])

    const cancelledTaskId = createTask('取消任务')
    const cancelledEventId = createTimedEvent('已取消', '2026-12-10T11:00', '2026-12-10T12:00')
    temp.db
      .prepare('UPDATE fixed_event SET cancelled = 1 WHERE id = ?')
      .run(cancelledEventId)
    expect(blockRow(cancelledTaskId, '2026-12-10T11:00', '2026-12-10T12:00').overlaps).toEqual([])
  })

  it('与其它块重叠上报 kind=block；同一任务的其它段也算冲突', () => {
    const taskOne = createTask('任务一')
    const taskTwo = createTask('任务二')
    const first = blockRow(taskOne, '2026-12-10T09:00', '2026-12-10T10:00').block
    const second = blockRow(taskTwo, '2026-12-10T09:30', '2026-12-10T10:30')
    expect(second.overlaps.map((row) => row.kind)).toEqual(['block'])
    expect(second.overlaps[0]).toMatchObject({
      kind: 'block',
      id: first.id,
      itemId: taskOne,
      title: '任务一',
      overlapStartLocal: '2026-12-10T09:30',
      overlapEndLocal: '2026-12-10T10:00',
    })

    // 同一任务的另一段。
    const sameTaskSegment = blockRow(taskOne, '2026-12-10T09:45', '2026-12-10T10:15')
    expect(sameTaskSegment.overlaps).toHaveLength(2)
    expect(sameTaskSegment.overlaps.map((row) => row.id).sort()).toEqual(
      [first.id, second.block.id].sort(),
    )
    expect(
      sameTaskSegment.overlaps.every(
        (row) => row.itemId === taskOne || row.itemId === taskTwo,
      ),
    ).toBe(true)
  })

  it('overlaps 排序：overlapStartLocal, kind, id 升序', () => {
    const taskId = createTask('目标')
    const otherTask = createTask('另一任务')
    const eventOne = createTimedEvent('日程一', '2026-12-10T10:00', '2026-12-10T12:00')
    const eventTwo = createTimedEvent('日程二', '2026-12-10T10:15', '2026-12-10T11:00')
    const blockOne = blockRow(otherTask, '2026-12-10T10:00', '2026-12-10T10:30').block

    const target = blockRow(taskId, '2026-12-10T10:00', '2026-12-10T11:00')
    expect(target.overlaps.map((row) => `${row.overlapStartLocal}|${row.kind}|${row.id}`)).toEqual([
      `2026-12-10T10:00|block|${blockOne.id}`,
      `2026-12-10T10:00|event|${eventOne}`,
      `2026-12-10T10:15|event|${eventTwo}`,
    ])
    for (let index = 1; index < target.overlaps.length; index += 1) {
      const prev = target.overlaps[index - 1]
      const current = target.overlaps[index]
      const ordered =
        prev.overlapStartLocal < current.overlapStartLocal ||
        (prev.overlapStartLocal === current.overlapStartLocal &&
          (prev.kind < current.kind || (prev.kind === current.kind && prev.id < current.id)))
      expect(ordered).toBe(true)
    }
  })
})

describe('改块 / 删块：版本校验与读模型', () => {
  it('改块保留 id、version+1、换日期后 range 位置正确；版本过期 → STALE_VERSION', () => {
    const taskId = createTask()
    const created = blockRow(taskId, '2026-12-10T09:00', '2026-12-10T10:00').block
    const updated = scheduling.save({
      id: created.id,
      itemId: taskId,
      expectedVersion: created.version,
      startLocal: '2026-12-11T14:00',
      endLocal: '2026-12-11T15:30',
    })
    expect(updated.block).toMatchObject({
      id: created.id,
      itemId: taskId,
      startLocal: '2026-12-11T14:00',
      endLocal: '2026-12-11T15:30',
      version: 2,
    })
    expect(calendar.range({ startDay: TEST_DAY, endDay: TEST_DAY }).blocks).toEqual([])
    expect(
      calendar
        .range({ startDay: TEST_DAY_NEXT, endDay: TEST_DAY_NEXT })
        .blocks.map((row) => row.id),
    ).toEqual([created.id])

    const stale = captureAppError(() =>
      scheduling.save({
        id: created.id,
        itemId: taskId,
        expectedVersion: 1,
        startLocal: '2026-12-11T16:00',
        endLocal: '2026-12-11T17:00',
      }),
    )
    expect(stale.code).toBe('STALE_VERSION')
    expect(stale.conflict).toMatchObject({ id: created.id, version: 2 })
    expect(
      temp.db
        .prepare('SELECT start_local, version FROM plan_block WHERE id = ?')
        .get(created.id),
    ).toEqual({ start_local: '2026-12-11T14:00', version: 2 })

    // 带 id 缺 expectedVersion / 块不存在 → INVALID_INPUT。
    expect(
      captureAppError(() =>
        scheduling.save({
          id: created.id,
          itemId: taskId,
          startLocal: '2026-12-11T16:00',
          endLocal: '2026-12-11T17:00',
        }),
      ).code,
    ).toBe('INVALID_INPUT')
    expect(
      captureAppError(() =>
        scheduling.save({
          id: 'missing-block',
          itemId: taskId,
          expectedVersion: 1,
          startLocal: '2026-12-11T16:00',
          endLocal: '2026-12-11T17:00',
        }),
      ).code,
    ).toBe('INVALID_INPUT')
  })

  it('删块：版本校验；删除后 range 不再返回；重复删除 → INVALID_INPUT', () => {
    const taskId = createTask()
    const block = blockRow(taskId, '2026-12-10T09:00', '2026-12-10T10:00').block

    expect(
      captureAppError(() =>
        scheduling.delete({ id: block.id, expectedVersion: 2 }),
      ).code,
    ).toBe('STALE_VERSION')
    expect(temp.db.prepare('SELECT COUNT(*) AS count FROM plan_block').get()).toEqual({ count: 1 })

    scheduling.delete({ id: block.id, expectedVersion: block.version })
    expect(calendar.range({ startDay: TEST_DAY, endDay: TEST_DAY }).blocks).toEqual([])
    expect(temp.db.prepare('SELECT COUNT(*) AS count FROM plan_block').get()).toEqual({ count: 0 })
    expect(
      captureAppError(() =>
        scheduling.delete({ id: block.id, expectedVersion: 1 }),
      ).code,
    ).toBe('INVALID_INPUT')
  })
})

describe('R04：改块/删块不动 item', () => {
  it('任务的 title/status/archived/version 与状态事件、投入均不变', () => {
    const taskId = createTask('只改计划')
    activity.record({ itemId: taskId, workDay: TEST_DAY, minutes: 30 })
    const snapshot = temp.db
      .prepare('SELECT title, status, archived, version, tray_order FROM item WHERE id = ?')
      .get(taskId)

    const block = blockRow(taskId, '2026-12-10T09:00', '2026-12-10T10:00').block
    scheduling.save({
      id: block.id,
      itemId: taskId,
      expectedVersion: block.version,
      startLocal: '2026-12-10T10:00',
      endLocal: '2026-12-10T11:00',
    })
    scheduling.delete({ id: block.id, expectedVersion: 2 })

    expect(
      temp.db
        .prepare('SELECT title, status, archived, version, tray_order FROM item WHERE id = ?')
        .get(taskId),
    ).toEqual(snapshot)
    expect(
      temp.db.prepare('SELECT COUNT(*) AS count FROM task_change WHERE item_id = ?').get(taskId),
    ).toEqual({ count: 0 })
    // 投入记录保留。
    // plannedMin 占位 0：该用例已建块，P1x 实现 plannedMin 后应改为块时长合计（p0ac 兼容补丁）。
  expect(activity.detail(taskId).totals).toEqual({ actualMin: 30, workLogCount: 1, plannedMin: 0 })
  })
})

describe('calendar.range 查询次数固定（blocks 批量）', () => {
  it('块数量增加不增加 range 查询次数', () => {
    const taskId = createTask()
    for (let index = 0; index < 3; index += 1) {
      const hour = String(9 + index).padStart(2, '0')
      blockRow(taskId, `2026-12-10T${hour}:00`, `2026-12-10T${hour}:30`)
    }
    const counting = createCountingDatabase(temp.db)
    const countingCalendar = createCalendarService({ db: counting.db })

    countingCalendar.range({ startDay: TEST_DAY, endDay: TEST_DAY })
    const countWith3 = counting.prepareCount()

    for (let index = 0; index < 20; index += 1) {
      blockRow(taskId, '2026-12-10T12:00', '2026-12-10T12:30')
    }
    countingCalendar.range({ startDay: TEST_DAY, endDay: TEST_DAY })
    const countWith23 = counting.prepareCount() - countWith3

    expect(countWith3).toBe(countWith23)
    // events 1 + deadlines 1 + blocks 1（本测试无截止项，状态事件批量不触发）。
    expect(countWith3).toBeLessThanOrEqual(6)
    expect(calendar.range({ startDay: TEST_DAY, endDay: TEST_DAY }).blocks).toHaveLength(23)
  })
})

describe('与归档永久删除的集成：块的级联清理', () => {
  it('删除已归档任务/本时，其（子任务的）时间块一并删除，不触发外键错误', () => {
    // 归档任务带块。
    const task = items.createTask({ title: '带块的归档任务' })
    scheduling.save({
      itemId: task.id,
      startLocal: '2026-12-10T09:00',
      endLocal: '2026-12-10T10:00',
    })
    const done = activity.transition({
      itemId: task.id,
      target: 'done',
      effectiveDay: TEST_DAY,
      expectedVersion: task.version,
    })
    archive.delete({ itemId: task.id, expectedVersion: done.item.version })
    expect(
      temp.db.prepare('SELECT COUNT(*) AS count FROM plan_block WHERE item_id = ?').get(task.id),
    ).toEqual({ count: 0 })
    expect(temp.db.prepare('SELECT COUNT(*) AS count FROM item WHERE id = ?').get(task.id)).toEqual({
      count: 0,
    })

    // 归档本：子任务带块，删本时子任务的块也要级联清掉。
    const book = books.create({ title: '带块子任务的本', children: ['子任务'] })
    const child = books.detail(book.id).children[0]
    scheduling.save({
      itemId: child.id,
      startLocal: '2026-12-10T11:00',
      endLocal: '2026-12-10T12:00',
    })
    books.confirmDone({
      bookId: book.id,
      expectedVersion: book.version,
      confirmedRemaining: 1,
    })
    archive.delete({ itemId: book.id, expectedVersion: 2 })
    expect(
      temp.db.prepare('SELECT COUNT(*) AS count FROM plan_block WHERE item_id = ?').get(child.id),
    ).toEqual({ count: 0 })
    expect(temp.db.prepare('SELECT COUNT(*) AS count FROM item WHERE id = ?').get(child.id)).toEqual({
      count: 0,
    })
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
