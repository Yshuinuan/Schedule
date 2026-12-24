import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { RepeatRuleDto } from '../../../src/shared/api'
import { createBoardService, type BoardService } from '../../../src/main/services/boardService'
import { createBookService, type BookService } from '../../../src/main/services/bookService'
import { createItemService, type ItemService } from '../../../src/main/services/itemService'
import { createSeriesService, type SeriesService } from '../../../src/main/services/seriesService'
import {
  createItemActivityService,
  type ItemActivityService,
} from '../../../src/main/services/transitionService'
import {
  createTempDatabase,
  TEST_DAY,
  TEST_DAY_NEXT,
  TEST_DAY_PREV,
  type TempDatabase,
} from '../helpers/database'

/**
 * 跨日整理：board.get(今天) 时整理 day < 今天且 closed_at IS NULL 的板。
 * 今天 = 2026-12-10；昨天 = 2026-12-09。
 */

let temp: TempDatabase
let items: ItemService
let boards: BoardService
let books: BookService
let series: SeriesService
let activity: ItemActivityService

beforeEach(async () => {
  temp = await createTempDatabase()
  items = createItemService({ db: temp.db, clock: temp.clock })
  boards = createBoardService({ db: temp.db, clock: temp.clock })
  books = createBookService({ db: temp.db, clock: temp.clock })
  series = createSeriesService({ db: temp.db, clock: temp.clock })
  activity = createItemActivityService({ db: temp.db, clock: temp.clock })
})

afterEach(() => {
  temp.cleanup()
})

function dailyRule(startDay: string): RepeatRuleDto {
  return {
    startDay,
    untilDay: null,
    frequency: 'daily',
    intervalN: 1,
    weekdays: [],
  }
}

interface FiveKindsFixture {
  readonly pendingTaskId: string
  readonly doneTaskId: string
  readonly plainId: string
  readonly repeatId: string
  readonly childId: string
  readonly bookId: string
}

/** 昨天板上放齐五种 kind：未完成 task、已完成 task、child、plain、repeat。 */
function placeFiveKindsOnYesterday(): FiveKindsFixture {
  const pendingTask = items.createTask({ title: '未完成独立任务' })
  const doneTask = items.createTask({ title: '已完成独立任务' })
  activity.transition({
    itemId: doneTask.id,
    target: 'done',
    effectiveDay: TEST_DAY_PREV,
    expectedVersion: doneTask.version,
  })
  const book = books.create({ title: '复习本', children: ['子任务'] })
  const child = books.detail(book.id).children[0]
  const plain = items.createPlainNote({ bodyMd: '普通便签保留原位' })
  series.create({ title: '每日重复', rule: dailyRule(TEST_DAY_PREV) })

  boards.place({ day: TEST_DAY_PREV, itemId: pendingTask.id, x: 0.05, y: 0.05, w: 0.1, h: 0.1 })
  boards.place({ day: TEST_DAY_PREV, itemId: doneTask.id, x: 0.2, y: 0.05, w: 0.1, h: 0.1 })
  boards.place({ day: TEST_DAY_PREV, itemId: child.id, x: 0.35, y: 0.05, w: 0.1, h: 0.1 })
  boards.place({ day: TEST_DAY_PREV, itemId: plain.id, x: 0.5, y: 0.05, w: 0.1, h: 0.1 })

  const before = boards.get(TEST_DAY_PREV)
  expect(before.cards).toHaveLength(5)
  const repeatItem = before.items.find((item) => item.kind === 'repeat')
  expect(repeatItem).toBeDefined()

  return {
    pendingTaskId: pendingTask.id,
    doneTaskId: doneTask.id,
    plainId: plain.id,
    repeatId: repeatItem?.id as string,
    childId: child.id,
    bookId: book.id,
  }
}

describe('跨日整理：五种 kind 各一条', () => {
  it('未完成 task 回框带来源日；已完成 task 留板；child 回本；plain/repeat 原位；板 closed', () => {
    const fixture = placeFiveKindsOnYesterday()

    // 访问「今天」触发整理。
    boards.get(TEST_DAY)

    // 原有五张卡全部保留，顺序不变。
    const prevAfter = boards.get(TEST_DAY_PREV)
    expect(prevAfter.cards.map((card) => card.itemId)).toEqual([
      fixture.repeatId,
      fixture.pendingTaskId,
      fixture.doneTaskId,
      fixture.childId,
      fixture.plainId,
    ])
    expect(prevAfter.items.map((item) => item.id)).toEqual([
      fixture.repeatId,
      fixture.pendingTaskId,
      fixture.doneTaskId,
      fixture.childId,
      fixture.plainId,
    ])
    expect(
      prevAfter.items.find((item) => item.id === fixture.doneTaskId),
    ).toMatchObject({ statusOnDay: 'done' })

    // 未完成 task 回框：带来源日、排在框末；plain 保留在昨天板上，不回框。
    const tray = items.listTray(TEST_DAY)
    expect(tray.map((item) => item.id)).toEqual([fixture.pendingTaskId])
    expect(tray.find((item) => item.id === fixture.pendingTaskId)).toMatchObject({
      kind: 'task',
      returnedFromDay: TEST_DAY_PREV,
    })
    expect(tray.at(-1)?.id).toBe(fixture.pendingTaskId)
    expect(tray.some(item => item.id === fixture.plainId)).toBe(false)

    // 已完成 task 自动归档、不在框内；repeat 不进框。
    expect(tray.map((item) => item.id)).not.toContain(fixture.doneTaskId)
    expect(tray.every((item) => item.kind !== 'repeat')).toBe(true)

    // 子任务仍在原本内，历史卡不变，不会变成独立任务。
    expect(books.detail(fixture.bookId).children.map((child) => child.id)).toEqual([
      fixture.childId,
    ])
    expect(prevAfter.cards.map((card) => card.itemId)).toContain(fixture.childId)
    expect(tray.map(item => item.id)).not.toContain(fixture.childId)

    // 每板只整理一次：closed_at 已写。
    const boardRow = temp.db
      .prepare('SELECT closed_at FROM board WHERE day = ?')
      .get(TEST_DAY_PREV) as { readonly closed_at: string | null }
    expect(boardRow.closed_at).not.toBeNull()
    // 今天的板不整理。
    expect(
      temp.db.prepare('SELECT closed_at FROM board WHERE day = ?').get(TEST_DAY),
    ).toEqual({ closed_at: null })
  })

  it('只整理一次：再次 board.get(今天) 不改变结果、不重复回框', () => {
    const fixture = placeFiveKindsOnYesterday()
    boards.get(TEST_DAY)

    const closedAtBefore = (
      temp.db.prepare('SELECT closed_at FROM board WHERE day = ?').get(TEST_DAY_PREV) as {
        readonly closed_at: string
      }
    ).closed_at
    const trayBefore = items.listTray(TEST_DAY)
    const cardIdsBefore = boards
      .get(TEST_DAY_PREV)
      .cards.map((card) => card.id)
      .sort()

    // 连续多次访问今天：板已 closed，不再整理。
    boards.get(TEST_DAY)
    boards.get(TEST_DAY)

    expect(items.listTray(TEST_DAY)).toEqual(trayBefore)
    expect(
      boards
        .get(TEST_DAY_PREV)
        .cards.map((card) => card.id)
        .sort(),
    ).toEqual(cardIdsBefore)
    expect(
      (
        temp.db.prepare('SELECT closed_at FROM board WHERE day = ?').get(TEST_DAY_PREV) as {
          readonly closed_at: string
        }
      ).closed_at,
    ).toBe(closedAtBefore)
    expect(
      items.listTray(TEST_DAY).find((item) => item.id === fixture.pendingTaskId)?.returnedFromDay,
    ).toBe(TEST_DAY_PREV)
  })

  it('今天/未来板不整理', () => {
    const task = items.createTask({ title: '未来板任务' })
    boards.place({ day: TEST_DAY_NEXT, itemId: task.id, x: 0.1, y: 0.1, w: 0.2, h: 0.2 })

    boards.get(TEST_DAY)

    expect(
      temp.db.prepare('SELECT closed_at FROM board WHERE day = ?').get(TEST_DAY_NEXT),
    ).toEqual({ closed_at: null })
    expect(boards.get(TEST_DAY_NEXT).cards).toHaveLength(1)
    // 未来板的卡片不会被回框。
    expect(items.listTray(TEST_DAY_NEXT)).toEqual([])
  })
})

describe('来源日取最近一次 / 再次跨日', () => {
  it('同一任务在两个未整理旧板上：来源日取较近的那天，保留两张旧卡，只回框一次', () => {
    const olderDay = '2026-12-08'
    const task = items.createTask({ title: '连续两天没做完' })
    boards.place({ day: olderDay, itemId: task.id, x: 0.1, y: 0.1, w: 0.2, h: 0.2 })
    boards.place({ day: TEST_DAY_PREV, itemId: task.id, x: 0.2, y: 0.2, w: 0.2, h: 0.2 })

    boards.get(TEST_DAY)

    expect(items.listTray(TEST_DAY).find((item) => item.id === task.id)).toMatchObject({
      returnedFromDay: TEST_DAY_PREV, // 12-09 比 12-08 更近
    })
    expect(boards.get(olderDay).cards).toMatchObject([{ itemId: task.id, x: .1 }])
    expect(boards.get(TEST_DAY_PREV).cards).toMatchObject([{ itemId: task.id, x: .2 }])
    expect(items.listTray(TEST_DAY)).toHaveLength(1)
  })

  it('回框后再放上今天的板、再次跨日：行为一致且来源日更新为今天', () => {
    const task = items.createTask({ title: '再次跨日' })
    boards.place({ day: TEST_DAY_PREV, itemId: task.id, x: 0.1, y: 0.1, w: 0.2, h: 0.2 })
    boards.get(TEST_DAY)
    expect(items.listTray(TEST_DAY).find((item) => item.id === task.id)?.returnedFromDay).toBe(
      TEST_DAY_PREV,
    )

    // 今天又把任务放到今天的板上。
    boards.place({ day: TEST_DAY, itemId: task.id, x: 0.1, y: 0.1, w: 0.2, h: 0.2 })
    expect(items.listTray(TEST_DAY)).toEqual([])

    // 时间推进到明天：访问明天（=新的今天）触发整理今天的板。
    temp.clock.setInstant(new Date(2026, 11, 11, 10, 0, 0))
    boards.get(TEST_DAY_NEXT)

    expect(boards.get(TEST_DAY).cards).toHaveLength(1)
    const tray = items.listTray(TEST_DAY_NEXT)
    expect(tray.find((item) => item.id === task.id)).toMatchObject({
      returnedFromDay: TEST_DAY, // 最近一次来源日更新为今天（12-10）
    })
    expect(tray.at(-1)?.id).toBe(task.id)
  })

  it('部分完成后次日继续做，保留原位置和当日状态，完成后不再回框', () => {
    const task = items.createTask({ title: '跨天报告', dueDay: TEST_DAY_NEXT })
    const card = boards.place({ day: TEST_DAY_PREV, itemId: task.id, x: .31, y: .21, w: .3, h: .22 })
    activity.transition({ itemId: task.id, target: 'in_progress', effectiveDay: TEST_DAY_PREV, expectedVersion: task.version })
    boards.get(TEST_DAY)
    const [returned] = items.listTray(TEST_DAY)
    expect(returned).toMatchObject({ id: task.id, status: 'in_progress', dueDay: TEST_DAY_NEXT })
    expect(boards.get(TEST_DAY_PREV).cards).toEqual([card])
    boards.place({ day: TEST_DAY, itemId: task.id, x: .6, y: .5, w: .25, h: .3 })
    expect(items.listTray(TEST_DAY)).toEqual([])
    activity.transition({ itemId: task.id, target: 'done', effectiveDay: TEST_DAY, expectedVersion: returned.version })
    temp.clock.setInstant(new Date(2026, 11, 11, 10))
    boards.get(TEST_DAY_NEXT)
    expect(items.listTray(TEST_DAY_NEXT)).toEqual([])
    expect(boards.get(TEST_DAY_PREV).items).toMatchObject([{ id: task.id, statusOnDay: 'in_progress' }])
    expect(boards.get(TEST_DAY).items).toMatchObject([{ id: task.id, statusOnDay: 'done' }])
  })

  it('预先排在未来白板上的任务保留旧卡，不会提前回框；手动收回未来卡后可以再次排期', () => {
    const task = items.createTask({ title: '已安排' })
    for (const day of [TEST_DAY_PREV, TEST_DAY_NEXT]) {
      boards.place({ day, itemId: task.id, x: .1, y: .1, w: .2, h: .2 })
    }
    boards.get(TEST_DAY)
    expect(items.listTray(TEST_DAY)).toEqual([])
    boards.remove({ day: TEST_DAY_NEXT, itemId: task.id })
    expect(items.listTray(TEST_DAY)).toMatchObject([{ id: task.id }])
    expect(boards.get(TEST_DAY_PREV).cards).toHaveLength(1)
  })
})
