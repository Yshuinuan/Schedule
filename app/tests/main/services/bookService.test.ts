import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { AppError } from '../../../src/shared/api'
import { AppErrorException } from '../../../src/shared/validation'
import { createBookService, MAX_BOOK_CHILDREN, type BookService } from '../../../src/main/services/bookService'
import { createItemService, type ItemService } from '../../../src/main/services/itemService'
import { createItemActivityService, type ItemActivityService } from '../../../src/main/services/transitionService'
import { createTempDatabase, TEST_DAY, TEST_DAY_PREV, type TempDatabase } from '../helpers/database'

/** 便签本与子任务数据层：真实临时 SQLite 库 + 固定时钟（今天=2026-12-10）。 */

let temp: TempDatabase
let books: BookService
let items: ItemService
let activity: ItemActivityService

beforeEach(async () => {
  temp = await createTempDatabase()
  books = createBookService({ db: temp.db, clock: temp.clock })
  items = createItemService({ db: temp.db, clock: temp.clock })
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

describe('迁移结论：本/子任务结构无需额外迁移（0001 已有索引与 CHECK）', () => {
  it('idx_item_parent_id_child_order 存在；child 必有父、非 child 必无父由 CHECK 锁死；0003 只补了重复任务的 series_skip', () => {
    const indexes = (
      temp.db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%'")
        .all() as Array<{ name: string }>
    ).map((row) => row.name)
    expect(indexes).toContain('idx_item_parent_id_child_order')

    // child 无父 → CHECK 失败。
    expect(() =>
      temp.db
        .prepare("INSERT INTO item (id, kind, origin_day) VALUES ('bad-child', 'child', ?)")
        .run(TEST_DAY),
    ).toThrowError(/CHECK constraint failed/)
    // 非 child 带父 → CHECK 失败（父行先建好，排除外键干扰）。
    temp.db
      .prepare("INSERT INTO item (id, kind, origin_day) VALUES ('parent-book', 'book', ?)")
      .run(TEST_DAY)
    expect(() =>
      temp.db
        .prepare(
          "INSERT INTO item (id, kind, origin_day, parent_id) VALUES ('bad-task', 'task', ?, 'parent-book')",
        )
        .run(TEST_DAY),
    ).toThrowError(/CHECK constraint failed/)
    // 迁移登记为 1–10（0002=状态/执行记录，0003=重复任务 series_skip，0004=固定日程，0005=弹性块，0006=重复日程索引，0007=文档与文档卡，0008=资源库，0009=资源检索，0010=番茄钟与设置；本/子任务结构都在 0001）。
    expect(
      temp.db.prepare('SELECT version FROM schema_migration ORDER BY version').all(),
    ).toEqual([
      { version: 1 },
      { version: 2 },
      { version: 3 },
      { version: 4 },
      { version: 5 },
      { version: 6 },
      { version: 7 },
      { version: 8 },
      { version: 9 },
      { version: 10 },
        { version: 11 },
        { version: 12 },
        { version: 13 },
        { version: 14 },
        { version: 15 },
        { version: 16 },
        { version: 17 },
        { version: 18 },
    ])
  })
})

describe('book.create', () => {
  it('快速列表 3 项：childCount=3、child_order 0/1/2，本字段按 trim 后入框末位', () => {
    const summary = books.create({
      title: '  数学复习  ',
      bodyMd: '期末复习计划',
      dueDay: '2026-02-28',
      priority: 2,
      children: ['  第一章  ', '第二章', '第三章'],
    })

    expect(summary).toMatchObject({
      title: '数学复习',
      bodyMd: '期末复习计划',
      dueDay: '2026-02-28',
      priority: 2,
      version: 1,
      trayOrder: 1,
      archived: false,
      childCount: 3,
      doneCount: 0,
      cancelledCount: 0,
      remainingCount: 3,
      estimateMinTotal: null,
      actualMinTotal: 0,
    })
    expect(summary.id).toMatch(/^[0-9a-f-]{36}$/)

    const detail = books.detail(summary.id)
    expect(detail.book).toEqual(summary)
    expect(detail.children.map((child) => child.title)).toEqual(['第一章', '第二章', '第三章'])
    // ItemDto 没有 childOrder 字段，直接查库确认 0/1/2（叠放顺序靠它）。
    const childRows = temp.db
      .prepare(
        'SELECT title, child_order, kind, parent_id, origin_day, status, archived FROM item WHERE parent_id = ? ORDER BY child_order ASC',
      )
      .all(summary.id) as Array<Record<string, unknown>>
    expect(childRows).toEqual([
      {
        title: '第一章',
        child_order: 0,
        kind: 'child',
        parent_id: summary.id,
        origin_day: TEST_DAY,
        status: 'pending',
        archived: 0,
      },
      {
        title: '第二章',
        child_order: 1,
        kind: 'child',
        parent_id: summary.id,
        origin_day: TEST_DAY,
        status: 'pending',
        archived: 0,
      },
      {
        title: '第三章',
        child_order: 2,
        kind: 'child',
        parent_id: summary.id,
        origin_day: TEST_DAY,
        status: 'pending',
        archived: 0,
      },
    ])
    // 本进入便签框（未归档）。
    expect(books.listTray().map((book) => book.id)).toEqual([summary.id])
  })

  it('空本 childCount=0，listTray 仍返回该本', () => {
    const summary = books.create({ title: '空本' })
    expect(summary.childCount).toBe(0)
    expect(summary.remainingCount).toBe(0)
    expect(summary.estimateMinTotal).toBeNull()
    expect(summary.actualMinTotal).toBe(0)
    expect(books.detail(summary.id).children).toEqual([])
    expect(books.listTray().map((book) => book.id)).toEqual([summary.id])
  })

  it('标题/子任务/日期/优先级非法 → INVALID_INPUT，且不落库', () => {
    const baselineBooks = books.listTray().length

    const cases: Array<() => unknown> = [
      () => books.create({ title: '' }),
      () => books.create({ title: '   ' }),
      () => books.create({ title: '任'.repeat(201) }),
      () => books.create({ title: '本', children: ['第一章', '', '第三章'] }),
      () => books.create({ title: '本', children: ['第一章', '   '] }),
      () => books.create({ title: '本', children: Array.from({ length: MAX_BOOK_CHILDREN + 1 }, (_, i) => `第${i + 1}项`) }),
      () => books.create({ title: '本', children: ['任'.repeat(201)] }),
      () => books.create({ title: '本', dueDay: '2026-02-30' }),
      () => books.create({ title: '本', priority: 4 }),
    ]
    for (const call of cases) {
      const error = captureAppError(call)
      expect(error.code).toBe('INVALID_INPUT')
      expect(error.retryable).toBe(false)
    }

    // 空字符串子任务明确报错，而不是静默丢弃。
    const emptyChild = captureAppError(() =>
      books.create({ title: '本', children: ['第一章', '', '第三章'] }),
    )
    expect(emptyChild.message).toContain('第 2 个子任务名称')
    expect(books.listTray()).toHaveLength(baselineBooks)
  })
})

describe('book.addChild', () => {
  it('追加子任务 child_order = MAX+1，标题 trim 后返回 ItemDto', () => {
    const book = books.create({ title: '本', children: ['第一章', '第二章'] })
    const child = books.addChild({ bookId: book.id, title: '  第三章  ' })

    expect(child).toMatchObject({
      kind: 'child',
      title: '第三章',
      parentId: book.id,
      originDay: TEST_DAY,
      status: 'pending',
      archived: false,
      version: 1,
    })
    expect(
      temp.db.prepare('SELECT child_order FROM item WHERE id = ?').get(child.id),
    ).toEqual({ child_order: 2 })
    expect(books.detail(book.id).children.map((row) => row.id).at(-1)).toBe(child.id)
  })

  it('归档本 / 不存在的本 / 非本事项 → INVALID_INPUT', () => {
    const archivedBook = books.create({ title: '空本归档' })
    books.confirmDone({
      bookId: archivedBook.id,
      expectedVersion: archivedBook.version,
      confirmedRemaining: 0,
    })
    expect(
      captureAppError(() => books.addChild({ bookId: archivedBook.id, title: '迟到子任务' })).code,
    ).toBe('INVALID_INPUT')

    expect(
      captureAppError(() => books.addChild({ bookId: 'missing-book', title: '子任务' })).code,
    ).toBe('INVALID_INPUT')

    const task = items.createTask({ title: '普通任务' })
    expect(
      captureAppError(() => books.addChild({ bookId: task.id, title: '子任务' })).code,
    ).toBe('INVALID_INPUT')
  })
})

describe('计数与汇总', () => {
  it('计数：2 done + 1 cancelled + 1 pending → done2/cancelled1/remaining1；取消立刻减少 remaining', () => {
    const book = books.create({ title: '计数本', children: ['A', 'B', 'C', 'D'] })
    const [childA, childB, childC] = books.detail(book.id).children

    activity.transition({ itemId: childA.id, target: 'done', effectiveDay: TEST_DAY, expectedVersion: 1 })
    activity.transition({ itemId: childB.id, target: 'done', effectiveDay: TEST_DAY, expectedVersion: 1 })
    activity.transition({
      itemId: childC.id,
      target: 'cancelled',
      effectiveDay: TEST_DAY,
      expectedVersion: 1,
    })

    expect(books.detail(book.id).book).toMatchObject({
      childCount: 4,
      doneCount: 2,
      cancelledCount: 1,
      remainingCount: 1,
    })

    // 取消一张仍 pending 的子任务：remaining 立刻减少、cancelled 立刻增加。
    const book2 = books.create({ title: '取消即减', children: ['X', 'Y'] })
    const [childX] = books.detail(book2.id).children
    expect(books.detail(book2.id).book.remainingCount).toBe(2)
    activity.transition({
      itemId: childX.id,
      target: 'cancelled',
      effectiveDay: TEST_DAY,
      expectedVersion: 1,
    })
    expect(books.detail(book2.id).book).toMatchObject({
      childCount: 2,
      doneCount: 0,
      cancelledCount: 1,
      remainingCount: 1,
    })
  })

  it('预计合计：60/null/30 → 90；全 null → null（不是 0）', () => {
    const mixed = books.create({ title: '预计混合', children: ['A', 'B', 'C'] })
    const [childA, , childC] = books.detail(mixed.id).children
    temp.db.prepare('UPDATE item SET estimate_min = ? WHERE id = ?').run(60, childA.id)
    temp.db.prepare('UPDATE item SET estimate_min = ? WHERE id = ?').run(30, childC.id)
    expect(books.detail(mixed.id).book.estimateMinTotal).toBe(90)
    expect(books.listTray().find((book) => book.id === mixed.id)?.estimateMinTotal).toBe(90)

    const allNull = books.create({ title: '预计全空', children: ['A', 'B'] })
    expect(books.detail(allNull.id).book.estimateMinTotal).toBeNull()
  })

  it('actualMinTotal 反例：子任务 A 两条投入 30+45、B 一条 20 → 95（不是 140/190）', () => {
    const book = books.create({ title: '投入汇合本', children: ['A', 'B'] })
    const [childA, childB] = books.detail(book.id).children

    activity.record({ itemId: childA.id, workDay: TEST_DAY_PREV, minutes: 30 })
    activity.record({ itemId: childA.id, workDay: TEST_DAY, minutes: 45 })
    activity.record({ itemId: childB.id, workDay: TEST_DAY, minutes: 20 })

    // 单个子任务自身的汇总仍正确（75）。
    expect(activity.detail(childA.id).totals).toEqual({ actualMin: 75, workLogCount: 2, plannedMin: 0 })

    const summary = books.detail(book.id).book
    expect(summary.actualMinTotal).toBe(95)
    expect(summary.actualMinTotal).not.toBe(140)
    expect(summary.actualMinTotal).not.toBe(190)

    // 无关任务上的投入不计入本汇总。
    const unrelated = items.createTask({ title: '无关任务' })
    activity.record({ itemId: unrelated.id, workDay: TEST_DAY, minutes: 10 })
    expect(books.detail(book.id).book.actualMinTotal).toBe(95)
    expect(books.listTray().find((row) => row.id === book.id)?.actualMinTotal).toBe(95)
  })
})

describe('book.listTray', () => {
  it('只列未归档本、按 tray_order,id；归档后消失；本不进 item.listTray', () => {
    const first = books.create({ title: '本一' })
    const task = items.createTask({ title: '普通任务' })
    const second = books.create({ title: '本二' })

    expect(books.listTray().map((book) => book.id)).toEqual([first.id, second.id])
    // item.listTray 只列独立任务/普通便签，永远不出现本（本由 book.listTray 出）。
    expect(items.listTray(TEST_DAY).map((item) => item.id)).toEqual([task.id])

    books.confirmDone({
      bookId: first.id,
      expectedVersion: first.version,
      confirmedRemaining: 0,
    })
    expect(books.listTray().map((book) => book.id)).toEqual([second.id])
  })
})

describe('book.detail 子任务顺序', () => {
  it('按 child_order,id 升序，不按标题/状态重排；归档后 detail 仍返回子任务', () => {
    const book = books.create({ title: '叠放顺序', children: ['B', 'A', 'C'] })
    expect(books.detail(book.id).children.map((child) => child.title)).toEqual(['B', 'A', 'C'])
    expect(
      books.detail(book.id).children.map(
        (child) => temp.db.prepare('SELECT child_order FROM item WHERE id = ?').get(child.id),
      ),
    ).toEqual([{ child_order: 0 }, { child_order: 1 }, { child_order: 2 }])

    // 完成第一张后顺序不变。
    const [first] = books.detail(book.id).children
    activity.transition({ itemId: first.id, target: 'done', effectiveDay: TEST_DAY, expectedVersion: 1 })
    expect(books.detail(book.id).children.map((child) => child.title)).toEqual(['B', 'A', 'C'])

    // 追加的子任务排在末尾。
    const added = books.addChild({ bookId: book.id, title: 'D' })
    expect(books.detail(book.id).children.map((child) => child.id).at(-1)).toBe(added.id)
    expect(books.detail(book.id).children.map((child) => child.title)).toEqual([
      'B',
      'A',
      'C',
      'D',
    ])

    // 归档后 detail 仍能返回全部子任务（B 已完成、A/C/D 仍执行 → remaining=3）。
    books.confirmDone({
      bookId: book.id,
      expectedVersion: book.version,
      confirmedRemaining: 3,
    })
    const archivedDetail = books.detail(book.id)
    expect(archivedDetail.book.archived).toBe(true)
    expect(archivedDetail.children).toHaveLength(4)
  })

  it('本不存在 / 非本事项 → INVALID_INPUT', () => {
    expect(captureAppError(() => books.detail('missing-book')).code).toBe('INVALID_INPUT')
    const task = items.createTask({ title: '不是本' })
    expect(captureAppError(() => books.detail(task.id)).code).toBe('INVALID_INPUT')
  })
})

describe('book.confirmDone', () => {
  it('confirmedRemaining 与服务端重算不一致 → STALE_VERSION + conflict 最新汇总，不改库', () => {
    const book = books.create({ title: '对账本', children: ['A', 'B'] })

    const error = captureAppError(() =>
      books.confirmDone({
        bookId: book.id,
        expectedVersion: book.version,
        confirmedRemaining: 1,
      }),
    )
    expect(error.code).toBe('STALE_VERSION')
    expect(error.retryable).toBe(false)
    expect(error.conflict).toMatchObject({
      id: book.id,
      remainingCount: 2,
      version: 1,
      archived: false,
    })

    const unchanged = books.detail(book.id).book
    expect(unchanged.archived).toBe(false)
    expect(unchanged.version).toBe(1)
    expect(books.listTray().map((row) => row.id)).toContain(book.id)
  })

  it('expectedVersion 不符 → STALE_VERSION + conflict 最新汇总', () => {
    const book = books.create({ title: '版本对账', children: ['A'] })
    const error = captureAppError(() =>
      books.confirmDone({
        bookId: book.id,
        expectedVersion: 99,
        confirmedRemaining: 1,
      }),
    )
    expect(error.code).toBe('STALE_VERSION')
    expect(error.conflict).toMatchObject({ id: book.id, remainingCount: 1, version: 1 })
    expect(books.detail(book.id).book.archived).toBe(false)
  })

  it('对账通过 → archived=1、version+1、listTray 不再返回；允许 remaining>0', () => {
    const book = books.create({ title: '整本完成', children: ['A', 'B'] })
    const archived = books.confirmDone({
      bookId: book.id,
      expectedVersion: book.version,
      confirmedRemaining: 2,
    })

    expect(archived).toMatchObject({
      id: book.id,
      archived: true,
      version: 2,
      childCount: 2,
      remainingCount: 2,
    })
    expect(books.listTray().map((row) => row.id)).not.toContain(book.id)
    expect(books.detail(book.id).children).toHaveLength(2)

    // 已归档再确认 → INVALID_INPUT。
    expect(
      captureAppError(() =>
        books.confirmDone({
          bookId: book.id,
          expectedVersion: archived.version,
          confirmedRemaining: 2,
        }),
      ).code,
    ).toBe('INVALID_INPUT')
  })

  it('空本/全部取消（remaining=0）也可确认归档', () => {
    const empty = books.create({ title: '空本确认' })
    const emptyArchived = books.confirmDone({
      bookId: empty.id,
      expectedVersion: empty.version,
      confirmedRemaining: 0,
    })
    expect(emptyArchived.archived).toBe(true)

    const allCancelled = books.create({ title: '全取消', children: ['A'] })
    const [child] = books.detail(allCancelled.id).children
    activity.transition({
      itemId: child.id,
      target: 'cancelled',
      effectiveDay: TEST_DAY,
      expectedVersion: 1,
    })
    const computed = books.detail(allCancelled.id).book
    expect(computed.remainingCount).toBe(0)
    expect(
      books.confirmDone({
        bookId: allCancelled.id,
        expectedVersion: computed.version,
        confirmedRemaining: 0,
      }).archived,
    ).toBe(true)
  })
})
