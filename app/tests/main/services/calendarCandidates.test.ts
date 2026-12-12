import type { Database as SqliteDatabase } from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import {
  createCalendarService,
  type CalendarService,
} from '../../../src/main/services/calendarService'
import { createBookService, type BookService } from '../../../src/main/services/bookService'
import { createItemService, type ItemService } from '../../../src/main/services/itemService'
import {
  createItemActivityService,
  type ItemActivityService,
} from '../../../src/main/services/transitionService'
import { createTempDatabase, TEST_DAY, TEST_DAY_NEXT, type TempDatabase } from '../helpers/database'

/**
 * `calendar.candidates`：全库未归档 task/child/repeat（不受今天板限制），
 * 子任务带所属本标题，排序 kind→title，一次查询无 N+1。
 */

let temp: TempDatabase
let items: ItemService
let books: BookService
let activity: ItemActivityService
let calendar: CalendarService

beforeEach(async () => {
  temp = await createTempDatabase()
  items = createItemService({ db: temp.db, clock: temp.clock })
  books = createBookService({ db: temp.db, clock: temp.clock })
  activity = createItemActivityService({ db: temp.db, clock: temp.clock })
  calendar = createCalendarService({ db: temp.db })
})

afterEach(() => {
  temp.cleanup()
})

describe('calendar.candidates', () => {
  it('跨日任务也在：任务只放在其它日期的板上时仍是候选（不受今天板限制）', () => {
    const placedOtherDay = items.createTask({ title: '明天板上的任务' })
    temp.db
      .prepare(
        `INSERT INTO board (day, created_at) VALUES (?, '2026-12-10T02:00:00.000Z')
         ON CONFLICT (day) DO NOTHING`,
      )
      .run(TEST_DAY_NEXT)
    temp.db
      .prepare(
        `INSERT INTO board_card (id, board_day, item_id, x, y, w, h, z_order)
         VALUES ('card-other-day', ?, ?, 0.1, 0.1, 0.2, 0.2, 0)`,
      )
      .run(TEST_DAY_NEXT, placedOtherDay.id)

    const notOnAnyBoard = items.createTask({ title: '还没上过板的任务' })

    const candidates = calendar.candidates()
    const ids = candidates.map((row) => row.id)
    expect(ids).toContain(placedOtherDay.id)
    expect(ids).toContain(notOnAnyBoard.id)
  })

  it('子任务带所属本标题（parentTitle），任务/重复任务为 null', () => {
    const book = books.create({ title: '复习本', children: ['第一章'] })
    const child = books.detail(book.id).children[0]
    const task = items.createTask({ title: '独立任务' })
    temp.db
      .prepare(
        `INSERT INTO item (id, kind, title, origin_day)
         VALUES ('repeat-candidate', 'repeat', '重复任务实例', ?)`,
      )
      .run(TEST_DAY)

    const candidates = calendar.candidates()
    expect(candidates.find((row) => row.id === child.id)).toMatchObject({
      kind: 'child',
      title: '第一章',
      parentTitle: '复习本',
    })
    expect(candidates.find((row) => row.id === task.id)?.parentTitle).toBeNull()
    expect(candidates.find((row) => row.id === 'repeat-candidate')?.parentTitle).toBeNull()
  })

  it('归档项排除；plain/book 不出现；排序 kind（task→child→repeat）再 title', () => {
    const archivedTask = items.createTask({ title: '已归档任务' })
    activity.transition({
      itemId: archivedTask.id,
      target: 'done',
      effectiveDay: TEST_DAY,
      expectedVersion: archivedTask.version,
    })
    const plain = items.createPlainNote({ bodyMd: '便签不是候选' })
    const book = books.create({ title: '本不是候选' })

    const taskB = items.createTask({ title: 'b 任务' })
    const taskA = items.createTask({ title: 'a 任务' })
    const childBook = books.create({ title: '父本', children: ['子任务'] })
    const child = books.detail(childBook.id).children[0]
    temp.db
      .prepare(
        `INSERT INTO item (id, kind, title, origin_day)
         VALUES ('repeat-candidate', 'repeat', '重复任务', ?)`,
      )
      .run(TEST_DAY)

    const candidates = calendar.candidates()
    const ids = candidates.map((row) => row.id)
    expect(ids).not.toContain(archivedTask.id)
    expect(ids).not.toContain(plain.id)
    expect(ids).not.toContain(book.id)
    // task（按 title）→ child → repeat。
    expect(ids).toEqual([taskA.id, taskB.id, child.id, 'repeat-candidate'])
    expect(candidates.map((row) => row.kind)).toEqual(['task', 'task', 'child', 'repeat'])
    expect(candidates.every((row) => row.archived === false)).toBe(true)
  })

  it('查询次数固定：候选数增加不增加查询次数', () => {
    for (let index = 0; index < 3; index += 1) {
      items.createTask({ title: `候选 ${index}` })
    }
    const counting = createCountingDatabase(temp.db)
    const countingCalendar = createCalendarService({ db: counting.db })
    countingCalendar.candidates()
    const countWith3 = counting.prepareCount()

    for (let index = 0; index < 20; index += 1) {
      items.createTask({ title: `追加候选 ${index}` })
    }
    expect(countingCalendar.candidates()).toHaveLength(23)
    const countWith23 = counting.prepareCount() - countWith3

    expect(countWith3).toBe(1) // 单条 LEFT JOIN 查询
    expect(countWith23).toBe(countWith3)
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
