import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { AppError } from '../../../src/shared/api'
import { AppErrorException } from '../../../src/shared/validation'
import {
  clampCardRect,
  createBoardService,
  MIN_CARD_H,
  MIN_CARD_W,
  type BoardService,
} from '../../../src/main/services/boardService'
import { createItemService, type ItemService } from '../../../src/main/services/itemService'
import { createTempDatabase, TEST_DAY, TEST_DAY_NEXT, type TempDatabase } from '../helpers/database'

/** 白板服务集成测试：真实临时 SQLite 库 + 固定时钟。 */

let temp: TempDatabase
let items: ItemService
let boards: BoardService

beforeEach(async () => {
  temp = await createTempDatabase()
  items = createItemService({ db: temp.db, clock: temp.clock })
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

function createNote(bodyMd: string) {
  return items.createPlainNote({ bodyMd })
}

function insertBook(): string {
  const id = 'book-seed'
  temp.db
    .prepare(
      "INSERT INTO item (id, kind, body_md, origin_day) VALUES (?, 'book', '整本', ?)",
    )
    .run(id, TEST_DAY)
  return id
}

describe('board.get 幂等读模型', () => {
  it('首次访问创建 board 行，二次访问不新增', () => {
    const first = boards.get(TEST_DAY)
    expect(first).toEqual({ day: TEST_DAY, cards: [], items: [] })
    expect(
      temp.db.prepare('SELECT COUNT(*) AS count FROM board WHERE day = ?').get(TEST_DAY),
    ).toEqual({ count: 1 })

    boards.get(TEST_DAY)
    expect(
      temp.db.prepare('SELECT COUNT(*) AS count FROM board WHERE day = ?').get(TEST_DAY),
    ).toEqual({ count: 1 })

    // 不同日期各自建板。
    boards.get(TEST_DAY_NEXT)
    expect(
      temp.db.prepare('SELECT COUNT(*) AS count FROM board WHERE day = ?').get(TEST_DAY_NEXT),
    ).toEqual({ count: 1 })
  })

  it('卡片按 z_order, id 稳定排序', () => {
    const noteA = createNote('第一张')
    const noteB = createNote('第二张')
    boards.place({ day: TEST_DAY, itemId: noteA.id, x: 0.1, y: 0.1, w: 0.2, h: 0.2 })
    boards.place({ day: TEST_DAY, itemId: noteB.id, x: 0.2, y: 0.2, w: 0.2, h: 0.2 })

    const snapshot = boards.get(TEST_DAY)
    expect(snapshot.cards.map((card) => card.itemId)).toEqual([noteA.id, noteB.id])
    expect(snapshot.cards.map((card) => card.zOrder)).toEqual([0, 1])
  })

  it('快照 items 覆盖当日全部卡片、与 cards 同序、不重复、不含未上板事项', () => {
    const noteA = createNote('上板 A')
    const noteB = createNote('上板 B')
    const notOnBoard = createNote('留在便签框')
    boards.place({ day: TEST_DAY, itemId: noteA.id, x: 0.1, y: 0.1, w: 0.2, h: 0.2 })
    boards.place({ day: TEST_DAY, itemId: noteB.id, x: 0.2, y: 0.2, w: 0.2, h: 0.2 })

    const snapshot = boards.get(TEST_DAY)
    const cardItemIds = snapshot.cards.map((card) => card.itemId)
    const snapshotItemIds = snapshot.items.map((item) => item.id)

    expect(snapshotItemIds).toEqual(cardItemIds)
    expect(new Set(snapshotItemIds).size).toBe(snapshotItemIds.length)
    expect(snapshotItemIds).not.toContain(notOnBoard.id)
    expect(snapshot.items.find((item) => item.id === noteA.id)?.bodyMd).toBe('上板 A')
  })
})

describe('board.place', () => {
  it('同日同事项重复摆放返回同一 cardId，不新增行且不改原坐标', () => {
    const note = createNote('重复放置')
    const first = boards.place({
      day: TEST_DAY,
      itemId: note.id,
      x: 0.1,
      y: 0.2,
      w: 0.2,
      h: 0.1,
    })
    const second = boards.place({
      day: TEST_DAY,
      itemId: note.id,
      x: 0.9,
      y: 0.9,
      w: 0.05,
      h: 0.05,
    })

    expect(second.id).toBe(first.id)
    expect(second.x).toBe(first.x)
    expect(second.y).toBe(first.y)
    expect(
      temp.db.prepare('SELECT COUNT(*) AS count FROM board_card').get(),
    ).toEqual({ count: 1 })
  })

  it('同事项在不同日期可各有一张卡，历史布局互不影响', () => {
    const note = createNote('跨日布局')
    const today = boards.place({ day: TEST_DAY, itemId: note.id, x: 0.1, y: 0.1, w: 0.2, h: 0.2 })
    const tomorrow = boards.place({
      day: TEST_DAY_NEXT,
      itemId: note.id,
      x: 0.5,
      y: 0.4,
      w: 0.2,
      h: 0.2,
    })

    expect(tomorrow.id).not.toBe(today.id)
    expect(boards.get(TEST_DAY).cards[0].x).toBe(0.1)
    expect(boards.get(TEST_DAY_NEXT).cards[0].x).toBe(0.5)
  })

  it('便签本不可整体上板（INVALID_INPUT）', () => {
    const bookId = insertBook()
    const error = captureAppError(() =>
      boards.place({ day: TEST_DAY, itemId: bookId, x: 0.1, y: 0.1, w: 0.2, h: 0.2 }),
    )
    expect(error.code).toBe('INVALID_INPUT')
    expect(error.message).toContain('便签本')
  })

  it('事项不存在时返回 INVALID_INPUT', () => {
    const error = captureAppError(() =>
      boards.place({ day: TEST_DAY, itemId: 'missing-item', x: 0.1, y: 0.1, w: 0.2, h: 0.2 }),
    )
    expect(error.code).toBe('INVALID_INPUT')
  })

  it('超界坐标夹紧后落库并返回最终值（x=-0.2→0，w 超板→卡边在板内）', () => {
    const note = createNote('夹紧坐标')
    const card = boards.place({
      day: TEST_DAY,
      itemId: note.id,
      x: -0.2,
      y: 1.5,
      w: 1.9,
      h: 0.001,
    })

    expect(card.x).toBe(0)
    expect(card.w).toBe(1)
    expect(card.h).toBe(MIN_CARD_H)
    expect(card.y).toBeCloseTo(1 - MIN_CARD_H, 9)
    expect(card.x + card.w).toBeLessThanOrEqual(1)
    expect(card.y + card.h).toBeLessThanOrEqual(1)

    // 落库值与返回值一致（不是只在内存里夹紧）。
    const stored = boards.get(TEST_DAY).cards[0]
    expect(stored).toEqual(card)
  })

  it('负宽高按最小尺寸处理，保持可见', () => {
    const note = createNote('负尺寸')
    const card = boards.place({
      day: TEST_DAY,
      itemId: note.id,
      x: 0.3,
      y: 0.3,
      w: -0.5,
      h: -1,
    })
    expect(card.w).toBe(MIN_CARD_W)
    expect(card.h).toBe(MIN_CARD_H)
  })
})

describe('board.move 乐观并发', () => {
  it('正常移动版本 +1，位置更新', () => {
    const note = createNote('移动我')
    const placed = boards.place({
      day: TEST_DAY,
      itemId: note.id,
      x: 0.1,
      y: 0.1,
      w: 0.2,
      h: 0.2,
    })
    const moved = boards.move({
      cardId: placed.id,
      x: 0.6,
      y: 0.5,
      expectedVersion: placed.version,
    })

    expect(moved.version).toBe(placed.version + 1)
    expect(moved.x).toBe(0.6)
    expect(moved.y).toBe(0.5)
    expect(moved.w).toBe(placed.w)
    expect(moved.h).toBe(placed.h)
  })

  it('版本过期返回 STALE_VERSION，conflict 带最新卡', () => {
    const note = createNote('版本冲突')
    const placed = boards.place({
      day: TEST_DAY,
      itemId: note.id,
      x: 0.1,
      y: 0.1,
      w: 0.2,
      h: 0.2,
    })
    const latest = boards.move({
      cardId: placed.id,
      x: 0.3,
      y: 0.3,
      expectedVersion: placed.version,
    })

    const error = captureAppError(() =>
      boards.move({ cardId: placed.id, x: 0.8, y: 0.8, expectedVersion: placed.version }),
    )
    expect(error.code).toBe('STALE_VERSION')
    expect(error.retryable).toBe(false)
    expect(error.conflict).toEqual(latest)
    // 冲突失败不写库。
    expect(boards.get(TEST_DAY).cards[0]).toEqual(latest)
  })

  it('移动超界坐标被夹紧', () => {
    const note = createNote('移动夹紧')
    const placed = boards.place({
      day: TEST_DAY,
      itemId: note.id,
      x: 0.5,
      y: 0.5,
      w: 0.2,
      h: 0.1,
    })
    const moved = boards.move({
      cardId: placed.id,
      x: -5,
      y: -5,
      expectedVersion: placed.version,
    })
    expect(moved.x).toBe(0)
    expect(moved.y).toBe(0)
  })

  it('卡片不存在返回 STALE_VERSION', () => {
    const error = captureAppError(() =>
      boards.move({ cardId: 'missing-card', x: 0, y: 0, expectedVersion: 1 }),
    )
    expect(error.code).toBe('STALE_VERSION')
  })
})

describe('board.remove 收纳', () => {
  it('移除该日摆放、事项保留并在便签框重新出现且排到框末', () => {
    const noteA = createNote('A')
    const noteB = createNote('B')
    const placed = boards.place({
      day: TEST_DAY,
      itemId: noteA.id,
      x: 0.1,
      y: 0.1,
      w: 0.2,
      h: 0.2,
    })
    expect(items.listTray(TEST_DAY).map((item) => item.id)).toEqual([noteB.id])

    boards.remove({ day: TEST_DAY, itemId: noteA.id })

    expect(boards.get(TEST_DAY).cards).toHaveLength(0)
    expect(items.listTray(TEST_DAY).map((item) => item.id)).toEqual([noteB.id, noteA.id])
    expect(placed.version).toBe(1)

    // 重复收纳幂等成功。
    expect(() => boards.remove({ day: TEST_DAY, itemId: noteA.id })).not.toThrow()
  })

  it('只删除所选日期的摆放，其它日期布局保留', () => {
    const note = createNote('只删今日')
    boards.place({ day: TEST_DAY, itemId: note.id, x: 0.1, y: 0.1, w: 0.2, h: 0.2 })
    boards.place({ day: TEST_DAY_NEXT, itemId: note.id, x: 0.5, y: 0.5, w: 0.2, h: 0.2 })

    boards.remove({ day: TEST_DAY, itemId: note.id })

    expect(boards.get(TEST_DAY).cards).toHaveLength(0)
    expect(boards.get(TEST_DAY_NEXT).cards).toHaveLength(1)
  })
})

describe('clampCardRect 纯函数', () => {
  it('正常值原样返回，边界值不越界', () => {
    expect(clampCardRect({ x: 0.25, y: 0.5, w: 0.3, h: 0.2 })).toEqual({
      x: 0.25,
      y: 0.5,
      w: 0.3,
      h: 0.2,
    })
    const edge = clampCardRect({ x: 1, y: 1, w: 0.5, h: 0.5 })
    expect(edge.x + edge.w).toBeLessThanOrEqual(1)
    expect(edge.y + edge.h).toBeLessThanOrEqual(1)
    expect(edge.x).toBeGreaterThanOrEqual(0)
    expect(edge.y).toBeGreaterThanOrEqual(0)
  })
})
