import type { Database as SqliteDatabase } from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import {
  createArchiveService,
  type ArchiveService,
} from '../../../src/main/services/archiveService'
import { createBookService, type BookService } from '../../../src/main/services/bookService'
import { createItemService, type ItemService } from '../../../src/main/services/itemService'
import {
  createItemActivityService,
  type ItemActivityService,
} from '../../../src/main/services/transitionService'
import { createTempDatabase, TEST_DAY, type TempDatabase } from '../helpers/database'

/** 归档读模型：archived task/plain + archived books，排序 version DESC, id DESC，无 N+1。 */

let temp: TempDatabase
let items: ItemService
let books: BookService
let activity: ItemActivityService
let archive: ArchiveService

beforeEach(async () => {
  temp = await createTempDatabase()
  items = createItemService({ db: temp.db, clock: temp.clock })
  books = createBookService({ db: temp.db, clock: temp.clock })
  activity = createItemActivityService({ db: temp.db, clock: temp.clock })
  archive = createArchiveService({ db: temp.db, clock: temp.clock })
})

afterEach(() => {
  temp.cleanup()
})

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

describe('item.listArchived', () => {
  it('空归档返回空数组', () => {
    expect(archive.listArchived()).toEqual({ items: [], books: [] })
  })

  it('items 只含 archived task/plain，不含子任务/重复实例/未归档项；books 只含归档本', () => {
    const archivedTaskId = completeTask('归档任务')
    items.createTask({ title: '未归档任务' })
    const archivedPlain = items.createPlainNote({ bodyMd: '手动归档的普通便签' })
    temp.db
      .prepare('UPDATE item SET archived = 1, version = version + 1 WHERE id = ?')
      .run(archivedPlain.id)

    // 子任务/重复实例即使 archived=1 也不应出现在 items（本轮归档读模型不含它们）。
    const book = books.create({ title: '未归档本', children: ['子任务'] })
    const child = books.detail(book.id).children[0]
    temp.db.prepare('UPDATE item SET archived = 1 WHERE id = ?').run(child.id)

    const archivedBook = books.create({ title: '归档本', children: ['子任务 A', '子任务 B'] })
    const archivedBookSummary = books.confirmDone({
      bookId: archivedBook.id,
      expectedVersion: archivedBook.version,
      confirmedRemaining: 2,
    })
    expect(archivedBookSummary.archived).toBe(true)

    const result = archive.listArchived()
    expect(result.items.map((item) => item.id)).toContain(archivedTaskId)
    expect(result.items.map((item) => item.id)).toContain(archivedPlain.id)
    expect(result.items.map((item) => item.id)).not.toContain(child.id)
    expect(result.items.every((item) => item.kind === 'task' || item.kind === 'plain')).toBe(true)
    expect(result.items.every((item) => item.archived)).toBe(true)

    expect(result.books.map((row) => row.id)).toEqual([archivedBook.id])
    expect(result.books[0]).toMatchObject({
      archived: true,
      childCount: 2,
      remainingCount: 2,
      estimateMinTotal: null,
      actualMinTotal: 0,
    })
    expect(result.books.map((row) => row.id)).not.toContain(book.id)
    // 归档本归档后仍可 detail 读到子任务（归档不清子任务）。
    expect(books.detail(archivedBook.id).children).toHaveLength(2)
  })

  it('排序：version DESC, id DESC（近期更新在前）', () => {
    // 两条任务都归档为 version 2；再手动归档一条 version 1 的普通便签（排在后面）。
    const taskA = completeTask('任务 A')
    const taskB = completeTask('任务 B')
    const plain = items.createPlainNote({ bodyMd: '普通便签' })
    temp.db.prepare('UPDATE item SET archived = 1 WHERE id = ?').run(plain.id)
    const expectedTaskOrder = [taskA, taskB].sort().reverse()
    const result = archive.listArchived()
    const version2 = result.items.filter((item) => item.version === 2).map((item) => item.id)
    const version1 = result.items.filter((item) => item.version === 1).map((item) => item.id)
    expect(version2).toEqual(expectedTaskOrder)
    expect(version1).toEqual([plain.id])
    // 整体检查比较器：version 降序、同 version 内 id 降序。
    for (let index = 1; index < result.items.length; index += 1) {
      const prev = result.items[index - 1]
      const current = result.items[index]
      const compare =
        prev.version !== current.version
          ? prev.version > current.version
          : prev.id > current.id
      expect(compare).toBe(true)
    }

    // 多个归档本同样按 version DESC, id DESC。
    for (const title of ['甲', '乙', '丙']) {
      const row = books.create({ title })
      books.confirmDone({ bookId: row.id, expectedVersion: row.version, confirmedRemaining: 0 })
    }
    const archivedBooks = archive.listArchived().books
    for (let index = 1; index < archivedBooks.length; index += 1) {
      const prev = archivedBooks[index - 1]
      const current = archivedBooks[index]
      const compare =
        prev.version !== current.version
          ? prev.version > current.version
          : prev.id > current.id
      expect(compare).toBe(true)
    }
  })

  it('查询次数固定：归档本数量增加也不会逐本查询（无 N+1）', () => {
    // 造 3 个归档本 + 2 个归档任务。
    for (const title of ['本一', '本二', '本三']) {
      const row = books.create({ title, children: ['子任务'] })
      books.confirmDone({ bookId: row.id, expectedVersion: row.version, confirmedRemaining: 1 })
    }
    completeTask('任务一')
    completeTask('任务二')

    const counting = createCountingDatabase(temp.db)
    const countingArchive = createArchiveService({ db: counting.db, clock: temp.clock })
    const result = countingArchive.listArchived()

    expect(result.items).toHaveLength(2)
    expect(result.books).toHaveLength(3)
    // listArchivedItems 1 + listArchivedBooks 1 + listChildAggregates 1 + listActualMinTotals 1。
    expect(counting.prepareCount()).toBeLessThanOrEqual(6)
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
