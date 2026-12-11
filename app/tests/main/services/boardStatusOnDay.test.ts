import type { Database as SqliteDatabase } from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { createBoardService, type BoardService } from '../../../src/main/services/boardService'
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

/**
 * board.get 的按日生效状态（statusOnDay / statusChangeDay）：
 * 折叠 `effective_day <= day` 的 task_change，按 (effective_day, seq) 取最后一条；
 * 无变更回退当前 status 且 statusChangeDay=null；查询次数不随卡数放大。
 */

let temp: TempDatabase
let items: ItemService
let boards: BoardService
let activity: ItemActivityService

beforeEach(async () => {
  temp = await createTempDatabase()
  items = createItemService({ db: temp.db, clock: temp.clock })
  boards = createBoardService({ db: temp.db, clock: temp.clock })
  activity = createItemActivityService({ db: temp.db, clock: temp.clock })
})

afterEach(() => {
  temp.cleanup()
})

describe('board.get 按日生效状态', () => {
  it('历史补记：昨天补记 done → 昨天 statusOnDay=done、statusChangeDay=昨天；坐标不变', () => {
    const task = items.createTask({ title: '跨日复习' })
    const placePrev = boards.place({
      day: TEST_DAY_PREV,
      itemId: task.id,
      x: 0.1,
      y: 0.2,
      w: 0.3,
      h: 0.4,
    })
    const placeToday = boards.place({
      day: TEST_DAY,
      itemId: task.id,
      x: 0.5,
      y: 0.6,
      w: 0.2,
      h: 0.1,
    })

    activity.transition({
      itemId: task.id,
      target: 'done',
      effectiveDay: TEST_DAY_PREV,
      expectedVersion: task.version,
    })

    const yesterday = boards.get(TEST_DAY_PREV)
    expect(yesterday.items).toHaveLength(1)
    expect(yesterday.items[0].statusOnDay).toBe('done')
    expect(yesterday.items[0].statusChangeDay).toBe(TEST_DAY_PREV)
    expect(yesterday.items[0].status).toBe('done')

    // 折叠语义：变更 effective_day <= 今天，今天读到同一条变更（详见汇报中的偏差说明）。
    const today = boards.get(TEST_DAY)
    expect(today.items[0].statusOnDay).toBe('done')
    expect(today.items[0].statusChangeDay).toBe(TEST_DAY_PREV)

    // 摆放坐标不受状态变更影响。
    expect(boards.get(TEST_DAY_PREV).cards[0]).toEqual(placePrev)
    expect(boards.get(TEST_DAY).cards[0]).toEqual(placeToday)
  })

  it('之后才完成的任务不倒推历史板：今天完成 → 昨天仍 pending/statusChangeDay=null', () => {
    const task = items.createTask({ title: '今天才完成' })
    boards.place({ day: TEST_DAY_PREV, itemId: task.id, x: 0.1, y: 0.1, w: 0.2, h: 0.2 })
    boards.place({ day: TEST_DAY, itemId: task.id, x: 0.1, y: 0.1, w: 0.2, h: 0.2 })

    activity.transition({
      itemId: task.id,
      target: 'done',
      effectiveDay: TEST_DAY,
      expectedVersion: task.version,
    })

    const yesterday = boards.get(TEST_DAY_PREV)
    expect(yesterday.items[0].statusOnDay).toBe('pending')
    expect(yesterday.items[0].statusChangeDay).toBeNull()

    const today = boards.get(TEST_DAY)
    expect(today.items[0].statusOnDay).toBe('done')
    expect(today.items[0].statusChangeDay).toBe(TEST_DAY)
  })

  it('同一天多次变更取 (effective_day, seq) 最后一条：撤销后当日回 pending', () => {
    const task = items.createTask({ title: '当天完成又撤销' })
    boards.place({ day: TEST_DAY, itemId: task.id, x: 0.1, y: 0.1, w: 0.2, h: 0.2 })

    const done = activity.transition({
      itemId: task.id,
      target: 'done',
      effectiveDay: TEST_DAY,
      expectedVersion: task.version,
    })
    expect(boards.get(TEST_DAY).items[0].statusOnDay).toBe('done')

    activity.transition({
      itemId: task.id,
      target: 'pending',
      effectiveDay: TEST_DAY,
      expectedVersion: done.item.version,
    })
    const snapshot = boards.get(TEST_DAY)
    expect(snapshot.items[0].statusOnDay).toBe('pending')
    expect(snapshot.items[0].statusChangeDay).toBe(TEST_DAY)
  })

  it('无状态变更的事项：statusOnDay 取当前 status、statusChangeDay=null（含普通便签）', () => {
    const note = items.createPlainNote({ bodyMd: '不在本轮的便签' })
    const task = items.createTask({ title: '还没动过' })
    boards.place({ day: TEST_DAY, itemId: note.id, x: 0.1, y: 0.1, w: 0.2, h: 0.2 })
    boards.place({ day: TEST_DAY, itemId: task.id, x: 0.3, y: 0.3, w: 0.2, h: 0.2 })

    const snapshot = boards.get(TEST_DAY)
    expect(snapshot.items.map((item) => item.id)).toEqual([note.id, task.id])
    for (const item of snapshot.items) {
      expect(item.statusOnDay).toBe(item.status)
      expect(item.statusChangeDay).toBeNull()
    }
    expect(snapshot.items[0].statusOnDay).toBe('pending')
  })

  it('查询次数固定：20 张卡与 1 张卡 prepare 次数相同，不随卡数放大', () => {
    // 用两个「非今天」的日期测量，避免跨日整理只在今天触发的额外查询干扰。
    const olderDay = '2026-12-08'
    const tasksOnPrev = Array.from({ length: 20 }, (_, index) =>
      items.createTask({ title: `昨日卡片 ${index}` }),
    )
    for (const task of tasksOnPrev) {
      boards.place({ day: TEST_DAY_PREV, itemId: task.id, x: 0.1, y: 0.1, w: 0.2, h: 0.2 })
    }
    const singleTask = items.createTask({ title: '更早唯一卡片' })
    boards.place({ day: olderDay, itemId: singleTask.id, x: 0.1, y: 0.1, w: 0.2, h: 0.2 })

    const counting = createCountingDatabase(temp.db)
    const countingBoards = createBoardService({ db: counting.db, clock: temp.clock })

    const prev = countingBoards.get(TEST_DAY_PREV)
    const countWith20Cards = counting.prepareCount()
    expect(prev.items).toHaveLength(20)

    const older = countingBoards.get(olderDay)
    const countWith1Card = counting.prepareCount() - countWith20Cards
    expect(older.items).toHaveLength(1)

    // 固定条数（ensureBoardRow / listCards / listItemsOnBoard / 状态折叠 / 历史基线 /
    // parentTitle / repeatLabel），20 张卡与 1 张卡完全一致，证明没有 N+1。
    expect(countWith20Cards).toBe(countWith1Card)
    expect(countWith20Cards).toBeLessThanOrEqual(10)
  })
})

/**
 * 统计 `db.prepare` 调用次数的代理：只统计服务显式准备语句的次数。
 * better-sqlite3 内部事务语句直接走原连接，不计入。
 */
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
