import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { AppError } from '../../../src/shared/api'
import { AppErrorException } from '../../../src/shared/validation'
import {
  createArchiveService,
  type ArchiveService,
} from '../../../src/main/services/archiveService'
import { createBoardService, type BoardService } from '../../../src/main/services/boardService'
import { createBookService, type BookService } from '../../../src/main/services/bookService'
import { createItemService, type ItemService } from '../../../src/main/services/itemService'
import {
  createItemActivityService,
  type ItemActivityService,
} from '../../../src/main/services/transitionService'
import {
  createTempDatabase,
  TEST_DAY,
  TEST_DAY_PREV,
  type TempDatabase,
} from '../helpers/database'

/** 归档恢复（restore）与永久级联删除（delete）。今天 = 2026-12-10。 */

let temp: TempDatabase
let items: ItemService
let books: BookService
let activity: ItemActivityService
let archive: ArchiveService
let boards: BoardService

beforeEach(async () => {
  temp = await createTempDatabase()
  items = createItemService({ db: temp.db, clock: temp.clock })
  books = createBookService({ db: temp.db, clock: temp.clock })
  activity = createItemActivityService({ db: temp.db, clock: temp.clock })
  archive = createArchiveService({ db: temp.db, clock: temp.clock })
  boards = createBoardService({ db: temp.db, clock: temp.clock })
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

function completeTask(title: string): string {
  const task = items.createTask({ title })
  activity.transition({
    itemId: task.id,
    target: 'done',
    effectiveDay: TEST_DAY,
    expectedVersion: task.version,
  })
  return task.id
}

function countRows(table: string, itemId: string): number {
  const column = table === 'item' ? 'id' : 'item_id'
  const row = temp.db
    .prepare(`SELECT COUNT(*) AS count FROM ${table} WHERE ${column} = ?`)
    .get(itemId) as { readonly count: number }
  return row.count
}

describe('item.restore：恢复归档项', () => {
  it('恢复已完成任务：回 pending、回框、投入与记录全保留', () => {
    const task = items.createTask({ title: '做完又恢复' })
    activity.record({
      itemId: task.id,
      workDay: TEST_DAY_PREV,
      minutes: 30,
      activity: '第一章',
    })
    activity.record({ itemId: task.id, workDay: TEST_DAY, minutes: 45, outcome: '掌握' })
    const done = activity.transition({
      itemId: task.id,
      target: 'done',
      effectiveDay: TEST_DAY,
      expectedVersion: task.version,
    })
    expect(done.item).toMatchObject({ archived: true, status: 'done', version: 2 })
    expect(archive.listArchived().items.map((item) => item.id)).toContain(task.id)

    const restored = archive.restore({
      itemId: task.id,
      expectedVersion: done.item.version,
    })
    expect(restored.item).toMatchObject({
      id: task.id,
      archived: false,
      status: 'pending',
      version: 3,
    })
    expect(restored.change).toMatchObject({
      itemId: task.id,
      effectiveDay: TEST_DAY, // 今天
      fromState: 'done',
      toState: 'pending',
      reason: '从归档恢复',
      reversesId: null,
    })
    expect(restored.change?.seq).toBe(2)
    expect(Number.isNaN(Date.parse(restored.change?.recordedAt ?? ''))).toBe(false)

    // 投入与历史记录全部保留。
    const detail = activity.detail(task.id)
    expect(detail.totals).toEqual({ actualMin: 75, workLogCount: 2, plannedMin: 0 })
    expect(detail.workLogs.map((log) => log.workDay)).toEqual([TEST_DAY_PREV, TEST_DAY])
    expect(detail.changes.map((change) => change.toState)).toEqual(['done', 'pending'])

    // 恢复后回到便签框；归档读模型不再返回。
    expect(items.listTray(TEST_DAY).map((item) => item.id)).toContain(task.id)
    expect(archive.listArchived().items.map((item) => item.id)).not.toContain(task.id)
  })

  it('恢复普通便签：archived=false、change=null、状态不变', () => {
    const plain = items.createPlainNote({ bodyMd: '归档的便签' })
    temp.db
      .prepare('UPDATE item SET archived = 1, version = version + 1 WHERE id = ?')
      .run(plain.id)

    const restored = archive.restore({ itemId: plain.id, expectedVersion: 2 })
    expect(restored.item).toMatchObject({
      id: plain.id,
      archived: false,
      status: 'pending',
      version: 3,
    })
    expect(restored.change).toBeNull()
    expect(items.listTray(TEST_DAY).map((item) => item.id)).toContain(plain.id)
  })

  it('恢复已归档本：取消归档，子任务与汇总保留', () => {
    const book = books.create({ title: '归档本', children: ['子任务'] })
    books.confirmDone({
      bookId: book.id,
      expectedVersion: book.version,
      confirmedRemaining: 1,
    })
    expect(archive.listArchived().books.map((row) => row.id)).toEqual([book.id])

    const restored = archive.restore({ itemId: book.id, expectedVersion: 2 })
    expect(restored.item).toMatchObject({ id: book.id, archived: false, version: 3 })
    expect(restored.change).toBeNull()
    expect(archive.listArchived().books).toHaveLength(0)
    expect(books.detail(book.id).children).toHaveLength(1)
    expect(books.listTray().map((row) => row.id)).toContain(book.id)
  })

  it('活动项 → INVALID_INPUT（先判归档，不混同 STALE_VERSION）；不存在 → INVALID_INPUT', () => {
    const active = items.createTask({ title: '没归档' })
    // 即使版本也不符，仍应按「非归档」报 INVALID_INPUT。
    expect(
      captureAppError(() => archive.restore({ itemId: active.id, expectedVersion: 99 })).code,
    ).toBe('INVALID_INPUT')
    expect(
      captureAppError(() => archive.restore({ itemId: 'missing-item', expectedVersion: 1 })).code,
    ).toBe('INVALID_INPUT')
  })

  it('版本过期 → STALE_VERSION + conflict 最新事项，库未变', () => {
    const taskId = completeTask('版本恢复')
    const error = captureAppError(() => archive.restore({ itemId: taskId, expectedVersion: 1 }))
    expect(error.code).toBe('STALE_VERSION')
    expect(error.retryable).toBe(false)
    expect(error.conflict).toMatchObject({ id: taskId, archived: true, version: 2 })

    const row = temp.db
      .prepare('SELECT archived, status, version FROM item WHERE id = ?')
      .get(taskId)
    expect(row).toEqual({ archived: 1, status: 'done', version: 2 })
  })
})

describe('item.delete：永久级联删除', () => {
  it('仅显式允许删除指定日期框中的活动便签，校验版本并排除已上板事项', () => {
    const note = items.createPlainNote({ bodyMd: '便签全文' })
    const task = items.createTask({ title: '任务' })
    const input = { itemId: note.id, expectedVersion: note.version, trayDay: TEST_DAY }
    expect(captureAppError(() => archive.delete({ ...input, expectedVersion: 100 })).code).toBe('STALE_VERSION')
    boards.place({ day: TEST_DAY, itemId: task.id, x: 0.1, y: 0.1, w: 0.2, h: 0.2 })
    expect(captureAppError(() => archive.delete({ ...input, itemId: task.id })).code).toBe('INVALID_INPUT')
    archive.delete(input)
    expect(items.listTray(TEST_DAY).some(row => row.id === note.id)).toBe(false)
    expect(captureAppError(() => archive.delete({ ...input, itemId: task.id, trayDay: TEST_DAY_PREV })).code).toBe('INVALID_INPUT')
    expect(items.listTray(TEST_DAY_PREV)).toHaveLength(0)
  })

  it('删除已归档任务：多日卡片、状态事件（含自引用撤销链）、投入全部清空', () => {
    const task = items.createTask({ title: '要删掉的归档任务' })
    const olderDay = '2026-12-08'
    boards.place({ day: olderDay, itemId: task.id, x: 0.1, y: 0.1, w: 0.2, h: 0.2 })
    boards.place({ day: TEST_DAY_PREV, itemId: task.id, x: 0.2, y: 0.2, w: 0.2, h: 0.2 })
    activity.record({ itemId: task.id, workDay: TEST_DAY_PREV, minutes: 30 })
    activity.record({ itemId: task.id, workDay: TEST_DAY, minutes: 45 })

    // 完成 → 撤销 → 再完成：制造 reverses_id 自引用事件链。
    const done1 = activity.transition({
      itemId: task.id,
      target: 'done',
      effectiveDay: TEST_DAY,
      expectedVersion: 1,
    })
    const undone = activity.transition({
      itemId: task.id,
      target: 'pending',
      effectiveDay: TEST_DAY,
      expectedVersion: done1.item.version,
    })
    const done2 = activity.transition({
      itemId: task.id,
      target: 'done',
      effectiveDay: TEST_DAY,
      expectedVersion: undone.item.version,
    })
    expect(undone.change.reversesId).toBe(done1.change.id)
    expect(countRows('board_card', task.id)).toBe(2)
    expect(countRows('work_log', task.id)).toBe(2)
    expect(countRows('task_change', task.id)).toBe(3)

    // 另一个未归档任务，删除后应保持不动。
    const other = items.createTask({ title: '不该被删' })

    archive.delete({ itemId: task.id, expectedVersion: done2.item.version })

    expect(countRows('item', task.id)).toBe(0)
    expect(countRows('board_card', task.id)).toBe(0)
    expect(countRows('task_change', task.id)).toBe(0)
    expect(countRows('work_log', task.id)).toBe(0)
    expect(archive.listArchived().items.map((item) => item.id)).not.toContain(task.id)
    expect(boards.get(olderDay).cards.map((card) => card.itemId)).not.toContain(task.id)
    expect(boards.get(TEST_DAY_PREV).cards.map((card) => card.itemId)).not.toContain(task.id)
    expect(countRows('item', other.id)).toBe(1)

    // 删除后再用同 ID 查询 → INVALID_INPUT（不抛未捕获异常）。
    expect(captureAppError(() => activity.detail(task.id)).code).toBe('INVALID_INPUT')
    expect(captureAppError(() => archive.restore({ itemId: task.id, expectedVersion: 99 })).code).toBe(
      'INVALID_INPUT',
    )
    expect(captureAppError(() => archive.delete({ itemId: task.id, expectedVersion: 99 })).code).toBe(
      'INVALID_INPUT',
    )
  })

  it('活动便签本核对子任务数后整本删除，连同已上板的子任务', () => {
    const book = books.create({ title: '课设', children: ['预习', '总结'] })
    const child = books.detail(book.id).children[0]
    boards.place({ day: TEST_DAY, itemId: child.id, x: 0.1, y: 0.1, w: 0.2, h: 0.2 })
    const input = { itemId: book.id, expectedVersion: book.version }
    expect(captureAppError(() => archive.delete({ ...input, activeBookChildCount: 1 })).code).toBe('STALE_VERSION')
    archive.delete({ ...input, activeBookChildCount: 2 })
    expect(books.listTray()).toHaveLength(0)
    expect(boards.get(TEST_DAY).cards).toHaveLength(0)
  })

  it('删除已归档本：本与全部子任务的卡片（跨多日）、状态事件、投入一并消失', () => {
    const book = books.create({ title: '删除本', children: ['子 A', '子 B'] })
    const [childA, childB] = books.detail(book.id).children
    const olderDay = '2026-12-08'

    // 子任务卡片分散在多个日期。
    boards.place({ day: olderDay, itemId: childA.id, x: 0.1, y: 0.1, w: 0.2, h: 0.2 })
    boards.place({ day: TEST_DAY_PREV, itemId: childA.id, x: 0.2, y: 0.2, w: 0.2, h: 0.2 })
    boards.place({ day: TEST_DAY, itemId: childB.id, x: 0.3, y: 0.3, w: 0.2, h: 0.2 })
    activity.record({ itemId: childA.id, workDay: TEST_DAY, minutes: 30 })
    activity.record({ itemId: childB.id, workDay: TEST_DAY, minutes: 20 })
    activity.transition({
      itemId: childA.id,
      target: 'done',
      effectiveDay: TEST_DAY,
      expectedVersion: 1,
    })
    books.confirmDone({
      bookId: book.id,
      expectedVersion: book.version,
      confirmedRemaining: 1, // childA done、childB 仍 pending
    })
    expect(countRows('board_card', childA.id)).toBe(2)
    expect(countRows('task_change', childA.id)).toBe(1)

    archive.delete({ itemId: book.id, expectedVersion: 2 })

    for (const id of [book.id, childA.id, childB.id]) {
      expect(countRows('item', id)).toBe(0)
      expect(countRows('board_card', id)).toBe(0)
      expect(countRows('task_change', id)).toBe(0)
      expect(countRows('work_log', id)).toBe(0)
    }
    expect(archive.listArchived().books).toHaveLength(0)
    expect(captureAppError(() => books.detail(book.id)).code).toBe('INVALID_INPUT')
    expect(boards.get(olderDay).cards).toHaveLength(0)
    expect(boards.get(TEST_DAY_PREV).cards).toHaveLength(0)
    expect(boards.get(TEST_DAY).cards).toHaveLength(0)
  })

  it('删除活动项 → INVALID_INPUT（先判归档）；版本过期 → STALE_VERSION 且库未变', () => {
    const active = items.createTask({ title: '没归档不能删' })
    expect(
      captureAppError(() => archive.delete({ itemId: active.id, expectedVersion: 99 })).code,
    ).toBe('INVALID_INPUT')

    const archivedId = completeTask('归档待删')
    const stale = captureAppError(() =>
      archive.delete({ itemId: archivedId, expectedVersion: 1 }),
    )
    expect(stale.code).toBe('STALE_VERSION')
    expect(stale.conflict).toMatchObject({ id: archivedId, archived: true, version: 2 })
    expect(countRows('item', archivedId)).toBe(1)

    // 不存在的 id → INVALID_INPUT。
    expect(
      captureAppError(() => archive.delete({ itemId: 'missing-item', expectedVersion: 1 })).code,
    ).toBe('INVALID_INPUT')
  })
})
