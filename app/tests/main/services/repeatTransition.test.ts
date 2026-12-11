import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { AppError, RepeatRuleDto } from '../../../src/shared/api'
import { AppErrorException } from '../../../src/shared/validation'
import { createBoardService, type BoardService } from '../../../src/main/services/boardService'
import { createBookService, type BookService } from '../../../src/main/services/bookService'
import { createSeriesService, type SeriesService } from '../../../src/main/services/seriesService'
import {
  createItemActivityService,
  type ItemActivityService,
} from '../../../src/main/services/transitionService'
import {
  createTempDatabase,
  TEST_DAY,
  TEST_DAY_NEXT,
  type TempDatabase,
} from '../helpers/database'

/** 重复实例可完成/取消/撤销（archived 恒为 0），且不影响其它日期实例。 */

let temp: TempDatabase
let boards: BoardService
let series: SeriesService
let activity: ItemActivityService
let books: BookService

beforeEach(async () => {
  temp = await createTempDatabase()
  boards = createBoardService({ db: temp.db, clock: temp.clock })
  series = createSeriesService({ db: temp.db, clock: temp.clock })
  activity = createItemActivityService({ db: temp.db, clock: temp.clock })
  books = createBookService({ db: temp.db, clock: temp.clock })
})

afterEach(() => {
  temp.cleanup()
})

function createDailySeries(): string {
  const rule: RepeatRuleDto = {
    startDay: TEST_DAY,
    untilDay: null,
    frequency: 'daily',
    intervalN: 1,
    weekdays: [],
  }
  return series.create({ title: '每日复习', rule }).id
}

function captureAppError(call: () => unknown): AppError {
  try {
    call()
  } catch (error) {
    if (error instanceof AppErrorException) return error.appError
    throw error
  }
  throw new Error('期望抛出 AppErrorException，但调用成功')
}

describe('repeat 实例 transition', () => {
  it('完成今天这次：statusOnDay=done、archived 恒 0；明天实例仍 pending', () => {
    const seriesId = createDailySeries()
    const todaySnapshot = boards.get(TEST_DAY)
    const todayItem = todaySnapshot.items[0]
    expect(todayItem).toMatchObject({ kind: 'repeat', seriesId, status: 'pending' })

    const done = activity.transition({
      itemId: todayItem.id,
      target: 'done',
      effectiveDay: TEST_DAY,
      expectedVersion: todayItem.version,
    })
    expect(done.item).toMatchObject({
      kind: 'repeat',
      status: 'done',
      archived: false, // R15：实例留在当次板上只划线，不归档
      version: 2,
    })
    expect(done.change).toMatchObject({ fromState: 'pending', toState: 'done', seq: 1 })

    const afterDone = boards.get(TEST_DAY)
    expect(afterDone.items[0]).toMatchObject({
      id: todayItem.id,
      statusOnDay: 'done',
      statusChangeDay: TEST_DAY,
      archived: false,
      repeatLabel: '每日',
    })
    // 卡片仍在原板。
    expect(afterDone.cards).toHaveLength(1)

    // 明天那条实例是独立记录，仍是 pending（互不影响）。
    const tomorrowSnapshot = boards.get(TEST_DAY_NEXT)
    expect(tomorrowSnapshot.items).toHaveLength(1)
    expect(tomorrowSnapshot.items[0].id).not.toBe(todayItem.id)
    expect(tomorrowSnapshot.items[0]).toMatchObject({
      kind: 'repeat',
      status: 'pending',
      statusOnDay: 'pending',
    })
  })

  it('取消 / 撤销往返：archived 始终 0，当次状态随 change 折叠', () => {
    createDailySeries()
    const todayItem = boards.get(TEST_DAY).items[0]

    const cancelled = activity.transition({
      itemId: todayItem.id,
      target: 'cancelled',
      effectiveDay: TEST_DAY,
      expectedVersion: todayItem.version,
      reason: '今天不做了',
    })
    expect(cancelled.item).toMatchObject({ status: 'cancelled', archived: false })

    const undone = activity.transition({
      itemId: todayItem.id,
      target: 'pending',
      effectiveDay: TEST_DAY,
      expectedVersion: cancelled.item.version,
    })
    expect(undone.item).toMatchObject({ status: 'pending', archived: false })
    expect(undone.change).toMatchObject({
      fromState: 'cancelled',
      toState: 'pending',
      reversesId: cancelled.change.id,
    })

    const snapshot = boards.get(TEST_DAY)
    expect(snapshot.items[0]).toMatchObject({ statusOnDay: 'pending', statusChangeDay: TEST_DAY })
    // 明天的实例没有被今天的取消/撤销影响。
    expect(boards.get(TEST_DAY_NEXT).items[0]).toMatchObject({ status: 'pending', archived: false })
  })

  it('便签本仍不能单独 transition（整本走 confirmDone）', () => {
    const book = books.create({ title: '整本', children: ['子任务'] })
    expect(book.archived).toBe(false)
    const error = captureAppError(() =>
      activity.transition({
        itemId: book.id,
        target: 'done',
        effectiveDay: TEST_DAY,
        expectedVersion: book.version,
      }),
    )
    expect(error.code).toBe('INVALID_INPUT')
    expect(error.message).toContain('便签本')
  })
})
