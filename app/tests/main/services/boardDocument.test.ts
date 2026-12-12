import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { AppError } from '../../../src/shared/api'
import { AppErrorException } from '../../../src/shared/validation'
import { createBoardService, type BoardService } from '../../../src/main/services/boardService'
import {
  createDocumentService,
  type DocumentService,
} from '../../../src/main/services/documentService'
import { createItemService, type ItemService } from '../../../src/main/services/itemService'
import {
  createTempDatabase,
  TEST_DAY,
  TEST_DAY_NEXT,
  TEST_DAY_PREV,
  type TempDatabase,
} from '../helpers/database'

/**
 * 文档卡与共享正文：placeDocument（未归档限 homeDay、归档可跨日、幂等、夹紧）、
 * removeDocument（幂等、不动文档）、board.get 两类卡并存但 items 只含事项、move 文档卡、
 * 同一文档三块板引用时改一次正文三处同步且 revisions 留两条旧版本。
 */

let temp: TempDatabase
let items: ItemService
let boards: BoardService
let documents: DocumentService

beforeEach(async () => {
  temp = await createTempDatabase()
  const clock = temp.clock
  items = createItemService({ db: temp.db, clock })
  boards = createBoardService({ db: temp.db, clock })
  documents = createDocumentService({ db: temp.db, clock })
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

describe('board.placeDocument', () => {
  it('未归档文档只能放在 homeDay 那天；同日同文档幂等返回原卡；夹紧规则同 board.place', () => {
    const doc = documents.create({ homeDay: TEST_DAY, title: '文档', bodyMd: '正文' })

    const card = boards.placeDocument({
      day: TEST_DAY,
      docId: doc.id,
      x: 0.9,
      y: 0.9,
      w: 0.4,
      h: 0.3,
    })
    expect(card).toMatchObject({ boardDay: TEST_DAY, itemId: null, docId: doc.id, version: 1 })
    // 超界坐标被夹紧（与事项卡同一 clampCardRect）。
    expect(card.x + card.w).toBeLessThanOrEqual(1 + 1e-9)
    expect(card.y + card.h).toBeLessThanOrEqual(1 + 1e-9)
    expect(card.w).toBeGreaterThan(0)
    expect(card.h).toBeGreaterThan(0)

    // 幂等：同日同文档再放一次返回原卡，不新增行、不改坐标。
    const again = boards.placeDocument({
      day: TEST_DAY,
      docId: doc.id,
      x: 0.1,
      y: 0.1,
      w: 0.2,
      h: 0.2,
    })
    expect(again.id).toBe(card.id)
    expect(boards.get(TEST_DAY).cards).toHaveLength(1)

    // 未归档 → 其它日期被拒。
    expect(
      captureAppError(() =>
        boards.placeDocument({ day: TEST_DAY_PREV, docId: doc.id, x: 0.1, y: 0.1, w: 0.2, h: 0.2 }),
      ).code,
    ).toBe('INVALID_INPUT')
    // 文档不存在 → INVALID_INPUT。
    expect(
      captureAppError(() =>
        boards.placeDocument({ day: TEST_DAY, docId: 'missing-doc', x: 0.1, y: 0.1, w: 0.2, h: 0.2 }),
      ).code,
    ).toBe('INVALID_INPUT')
  })

  it('归档后同一文档可跨日引用（R26）', () => {
    const doc = documents.create({ homeDay: TEST_DAY, title: '共享文档', bodyMd: '正文' })
    const archived = documents.archive({ id: doc.id, expectedVersion: doc.version })

    const home = boards.placeDocument({
      day: TEST_DAY,
      docId: doc.id,
      x: 0.1,
      y: 0.1,
      w: 0.2,
      h: 0.2,
    })
    const prev = boards.placeDocument({
      day: TEST_DAY_PREV,
      docId: doc.id,
      x: 0.2,
      y: 0.2,
      w: 0.2,
      h: 0.2,
    })
    const next = boards.placeDocument({
      day: TEST_DAY_NEXT,
      docId: doc.id,
      x: 0.3,
      y: 0.3,
      w: 0.2,
      h: 0.2,
    })
    expect([home.boardDay, prev.boardDay, next.boardDay]).toEqual([
      TEST_DAY,
      TEST_DAY_PREV,
      TEST_DAY_NEXT,
    ])
    expect([home.docId, prev.docId, next.docId]).toEqual([doc.id, doc.id, doc.id])
    expect(archived.archived).toBe(true)
    // 三块板各自有一张文档卡。
    expect(boards.get(TEST_DAY_PREV).cards.map((card) => card.docId)).toEqual([doc.id])
    expect(boards.get(TEST_DAY_NEXT).cards.map((card) => card.docId)).toEqual([doc.id])
  })
})

describe('board.get 两类卡并存；board.move 文档卡', () => {
  it('cards 同时含事项卡与文档卡；items 仍只含事项卡对应事项', () => {
    const task = items.createTask({ title: '事项卡任务' })
    const doc = documents.create({ homeDay: TEST_DAY, title: '文档卡', bodyMd: '正文' })
    boards.place({ day: TEST_DAY, itemId: task.id, x: 0.05, y: 0.05, w: 0.15, h: 0.15 })
    boards.placeDocument({ day: TEST_DAY, docId: doc.id, x: 0.5, y: 0.5, w: 0.2, h: 0.2 })

    const snapshot = boards.get(TEST_DAY)
    expect(snapshot.cards).toHaveLength(2)
    const itemCard = snapshot.cards.find((card) => card.itemId !== null)
    const docCard = snapshot.cards.find((card) => card.docId !== null)
    expect(itemCard?.itemId).toBe(task.id)
    expect(itemCard?.docId).toBeNull()
    expect(docCard?.docId).toBe(doc.id)
    expect(docCard?.itemId).toBeNull()
    // items 只含事项卡对应事项（不把文档塞进去）。
    expect(snapshot.items.map((item) => item.id)).toEqual([task.id])
  })

  it('move 对文档卡同样适用（只改坐标、版本+1）；版本过期 → STALE_VERSION', () => {
    const doc = documents.create({ homeDay: TEST_DAY, title: '可移动文档', bodyMd: '正文' })
    const card = boards.placeDocument({
      day: TEST_DAY,
      docId: doc.id,
      x: 0.1,
      y: 0.1,
      w: 0.2,
      h: 0.2,
    })

    const moved = boards.move({
      cardId: card.id,
      x: 0.5,
      y: 0.4,
      expectedVersion: card.version,
    })
    expect(moved).toMatchObject({ id: card.id, docId: doc.id, version: 2 })
    expect(moved.x).toBeCloseTo(0.5)
    expect(moved.y).toBeCloseTo(0.4)
    // 文档本身没有被移动影响。
    expect(documents.detail(doc.id).doc.version).toBe(1)

    const stale = captureAppError(() =>
      boards.move({ cardId: card.id, x: 0.1, y: 0.1, expectedVersion: card.version }),
    )
    expect(stale.code).toBe('STALE_VERSION')
    expect(stale.conflict).toMatchObject({ id: card.id, version: 2 })
  })
})

describe('board.removeDocument', () => {
  it('只移除该日那张文档卡；文档与版本历史不动；无卡（或重复移除）幂等成功', () => {
    const doc = documents.create({ homeDay: TEST_DAY, title: '移除测试', bodyMd: '正文' })
    boards.placeDocument({ day: TEST_DAY, docId: doc.id, x: 0.1, y: 0.1, w: 0.2, h: 0.2 })

    expect(() => boards.removeDocument({ day: TEST_DAY, docId: doc.id })).not.toThrow()
    expect(boards.get(TEST_DAY).cards).toEqual([])
    // 文档与版本历史不动。
    expect(documents.detail(doc.id).doc).toMatchObject({ title: '移除测试', version: 1 })
    // 同一命令再执行 0 行也成功；从没放过卡的日期同样成功。
    expect(() => boards.removeDocument({ day: TEST_DAY, docId: doc.id })).not.toThrow()
    expect(() => boards.removeDocument({ day: TEST_DAY_PREV, docId: doc.id })).not.toThrow()
    expect(temp.db.prepare('SELECT COUNT(*) AS count FROM document').get()).toEqual({ count: 1 })
  })
})

describe('共享正文：三块板引用同一文档，改一次三处同步', () => {
  it('三块板各一张卡引用同一 doc；保存一次后三处读到新正文、revisions 恰两条旧版本、卡片未被改动', () => {
    // create(v1) → save(v2, revision v1) → archive(v3) → 三块板放卡 → save(v4, revision v3)。
    const created = documents.create({ homeDay: TEST_DAY, title: '标题 v1', bodyMd: '正文 v1' })
    const second = documents.save({
      id: created.id,
      homeDay: TEST_DAY,
      title: '标题 v2',
      bodyMd: '正文 v2',
      expectedVersion: created.version,
    })
    const archived = documents.archive({ id: created.id, expectedVersion: second.version })
    expect(archived.archived).toBe(true)

    const days = [TEST_DAY_PREV, TEST_DAY, TEST_DAY_NEXT]
    const placedCards = days.map((day) =>
      boards.placeDocument({ day, docId: created.id, x: 0.1, y: 0.1, w: 0.2, h: 0.2 }),
    )
    expect(placedCards.every((card) => card.docId === created.id && card.itemId === null)).toBe(true)

    const saved = documents.save({
      id: created.id,
      homeDay: TEST_DAY,
      title: '标题 v3',
      bodyMd: '正文 v3（改一次，三处同步）',
      expectedVersion: archived.version,
    })
    expect(saved.version).toBe(4)

    const detail = documents.detail(created.id)
    expect(detail.doc.bodyMd).toBe('正文 v3（改一次，三处同步）')
    // 两条旧版本：第一次保存前的 v1、最后一次保存前的 v3（归档不写 revision）。
    expect(detail.revisions.map((revision) => revision.version)).toEqual([3, 1])
    expect(detail.revisions.map((revision) => revision.bodyMd)).toEqual(['正文 v2', '正文 v1'])

    // 三块白板上的卡仍引用同一文档，且卡本身未被保存动作改动。
    for (const [index, day] of days.entries()) {
      const snapshot = boards.get(day)
      expect(snapshot.cards).toHaveLength(1)
      expect(snapshot.cards[0]).toMatchObject({
        id: placedCards[index].id,
        docId: created.id,
        itemId: null,
        version: 1,
      })
      expect(snapshot.items).toEqual([]) // 文档卡不进入 items
    }
  })
})
