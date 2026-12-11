import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { AppError } from '../../../src/shared/api'
import { AppErrorException } from '../../../src/shared/validation'
import { createBoardService, type BoardService } from '../../../src/main/services/boardService'
import { createBookService, type BookService } from '../../../src/main/services/bookService'
import { createItemService, type ItemService } from '../../../src/main/services/itemService'
import {
  createItemActivityService,
  type ItemActivityService,
} from '../../../src/main/services/transitionService'
import { createTempDatabase, TEST_DAY, type TempDatabase } from '../helpers/database'

/** 子任务上板 / parentTitle / 取放与状态联动（真实临时 SQLite 库）。 */

let temp: TempDatabase
let items: ItemService
let books: BookService
let boards: BoardService
let activity: ItemActivityService

beforeEach(async () => {
  temp = await createTempDatabase()
  items = createItemService({ db: temp.db, clock: temp.clock })
  books = createBookService({ db: temp.db, clock: temp.clock })
  boards = createBoardService({ db: temp.db, clock: temp.clock })
  activity = createItemActivityService({ db: temp.db, clock: temp.clock })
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

describe('子任务上板与 parentTitle', () => {
  it('child 上板成功，board.get 的 items 带本名；非 child 的 parentTitle=null', () => {
    const book = books.create({ title: '数学复习本', children: ['第三章习题'] })
    const [child] = books.detail(book.id).children
    const task = items.createTask({ title: '独立任务' })

    const childCard = boards.place({
      day: TEST_DAY,
      itemId: child.id,
      x: 0.1,
      y: 0.1,
      w: 0.2,
      h: 0.2,
    })
    const taskCard = boards.place({
      day: TEST_DAY,
      itemId: task.id,
      x: 0.4,
      y: 0.4,
      w: 0.2,
      h: 0.2,
    })

    const snapshot = boards.get(TEST_DAY)
    expect(snapshot.cards.map((card) => card.itemId)).toEqual([child.id, task.id])
    expect(snapshot.items.map((item) => item.id)).toEqual([child.id, task.id])
    expect(snapshot.items[0]).toMatchObject({
      id: child.id,
      kind: 'child',
      parentTitle: '数学复习本',
      statusOnDay: 'pending',
      statusChangeDay: null,
    })
    expect(snapshot.items[1]).toMatchObject({ id: task.id, kind: 'task', parentTitle: null })
    expect(childCard.itemId).toBe(child.id)
    expect(taskCard.itemId).toBe(task.id)
  })

  it('便签本不可上板（INVALID_INPUT）；子任务上板后 item.listTray 仍不含它，本仍在 book.listTray', () => {
    const book = books.create({ title: '不能上板的本', children: ['子任务'] })
    const [child] = books.detail(book.id).children

    expect(
      captureAppError(() =>
        boards.place({ day: TEST_DAY, itemId: book.id, x: 0.1, y: 0.1, w: 0.2, h: 0.2 }),
      ).message,
    ).toContain('便签本')

    // 未上板时：item.listTray 既不含本也不含子任务。
    expect(items.listTray(TEST_DAY)).toEqual([])

    boards.place({ day: TEST_DAY, itemId: child.id, x: 0.1, y: 0.1, w: 0.2, h: 0.2 })
    expect(items.listTray(TEST_DAY)).toEqual([])
    expect(books.listTray().map((row) => row.id)).toEqual([book.id])
    expect(books.detail(book.id).children.map((row) => row.id)).toEqual([child.id])
  })

  it('board.remove 子任务后 book.detail 仍含它，且不改它的 tray_order', () => {
    const book = books.create({ title: '取放本', children: ['子任务'] })
    const [child] = books.detail(book.id).children
    const beforeTrayOrder = temp.db
      .prepare('SELECT tray_order FROM item WHERE id = ?')
      .get(child.id)

    boards.place({ day: TEST_DAY, itemId: child.id, x: 0.1, y: 0.1, w: 0.2, h: 0.2 })
    boards.remove({ day: TEST_DAY, itemId: child.id })

    expect(boards.get(TEST_DAY).cards).toHaveLength(0)
    expect(books.detail(book.id).children.map((row) => row.id)).toEqual([child.id])
    expect(temp.db.prepare('SELECT tray_order FROM item WHERE id = ?').get(child.id)).toEqual(
      beforeTrayOrder,
    )
    expect(items.listTray(TEST_DAY)).toEqual([])
  })
})

describe('子任务状态变更', () => {
  it('child 可完成/取消/撤销往返，子任务不归档，本内计数联动；book 拒绝 transition', () => {
    const book = books.create({ title: '状态本', children: ['子任务'] })
    const [child] = books.detail(book.id).children
    boards.place({ day: TEST_DAY, itemId: child.id, x: 0.1, y: 0.1, w: 0.2, h: 0.2 })

    const done = activity.transition({
      itemId: child.id,
      target: 'done',
      effectiveDay: TEST_DAY,
      expectedVersion: child.version,
    })
    expect(done.item).toMatchObject({ kind: 'child', status: 'done', archived: false })
    expect(boards.get(TEST_DAY).items[0]).toMatchObject({
      id: child.id,
      statusOnDay: 'done',
      statusChangeDay: TEST_DAY,
      parentTitle: '状态本',
    })
    expect(books.detail(book.id).book).toMatchObject({
      childCount: 1,
      doneCount: 1,
      remainingCount: 0,
    })

    const undone = activity.transition({
      itemId: child.id,
      target: 'pending',
      effectiveDay: TEST_DAY,
      expectedVersion: done.item.version,
    })
    expect(undone.item.status).toBe('pending')
    expect(undone.item.archived).toBe(false)
    expect(books.detail(book.id).book).toMatchObject({ doneCount: 0, remainingCount: 1 })

    const cancelled = activity.transition({
      itemId: child.id,
      target: 'cancelled',
      effectiveDay: TEST_DAY,
      expectedVersion: undone.item.version,
    })
    expect(cancelled.item.archived).toBe(false)
    expect(books.detail(book.id).book).toMatchObject({
      cancelledCount: 1,
      doneCount: 0,
      remainingCount: 0,
    })
    expect(boards.get(TEST_DAY).items[0].statusOnDay).toBe('cancelled')

    // 整本只走 confirmDone，不能单独 transition。
    const bookError = captureAppError(() =>
      activity.transition({
        itemId: book.id,
        target: 'done',
        effectiveDay: TEST_DAY,
        expectedVersion: book.version,
      }),
    )
    expect(bookError.code).toBe('INVALID_INPUT')
    expect(bookError.message).toContain('便签本')
  })

  it('record 可记在子任务上并计入本 actualMinTotal；book 不能直接记投入', () => {
    const book = books.create({ title: '投入本', children: ['子任务 A', '子任务 B'] })
    const [childA, childB] = books.detail(book.id).children

    activity.record({ itemId: childA.id, workDay: TEST_DAY, minutes: 30 })
    activity.record({ itemId: childA.id, workDay: TEST_DAY, minutes: 45 })
    activity.record({ itemId: childB.id, workDay: TEST_DAY, minutes: 20 })
    expect(books.detail(book.id).book.actualMinTotal).toBe(95)

    const bookError = captureAppError(() =>
      activity.record({ itemId: book.id, workDay: TEST_DAY, minutes: 10 }),
    )
    expect(bookError.code).toBe('INVALID_INPUT')
    expect(bookError.message).toContain('子任务')
  })
})
