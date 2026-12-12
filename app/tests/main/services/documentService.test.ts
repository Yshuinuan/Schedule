import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { AppError } from '../../../src/shared/api'
import { AppErrorException } from '../../../src/shared/validation'
import { createBoardService, type BoardService } from '../../../src/main/services/boardService'
import {
  createDocumentService,
  type DocumentService,
} from '../../../src/main/services/documentService'
import { createTempDatabase, TEST_DAY, type TempDatabase } from '../helpers/database'

/** 白板文档：新建 / 保存版本链（旧版本留档）/ 详情 / 归档（不动卡）。今天 = 2026-12-10。 */

let temp: TempDatabase
let documents: DocumentService
let boards: BoardService

beforeEach(async () => {
  temp = await createTempDatabase()
  documents = createDocumentService({ db: temp.db, clock: temp.clock })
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

describe('document.create', () => {
  it('新建：homeDay 必填、title trim 后可空、version=1、archived=false，且不建卡', () => {
    const hero = documents.create({ homeDay: TEST_DAY, title: '  第一章  ', bodyMd: '# 正文' })
    expect(hero).toMatchObject({
      homeDay: TEST_DAY,
      title: '第一章',
      bodyMd: '# 正文',
      version: 1,
      archived: false,
    })
    const untitled = documents.create({ homeDay: TEST_DAY, title: '   ', bodyMd: '无标题也行' })
    expect(untitled.title).toBe('')

    // 不建卡：board.get 当天没有卡片。
    expect(boards.get(TEST_DAY).cards).toEqual([])
    expect(temp.db.prepare('SELECT COUNT(*) AS count FROM board_card').get()).toEqual({ count: 0 })
  })

  it('非法入参 → INVALID_INPUT（homeDay 非法 / 标题超长 / 正文超长 / 新建带 id）', () => {
    expect(
      captureAppError(() =>
        documents.create({ homeDay: '2026-02-30', title: 'x', bodyMd: '' }),
      ).code,
    ).toBe('INVALID_INPUT')
    expect(
      captureAppError(() =>
        documents.create({ homeDay: TEST_DAY, title: '标'.repeat(201), bodyMd: '' }),
      ).code,
    ).toBe('INVALID_INPUT')
    expect(
      captureAppError(() =>
        documents.create({ homeDay: TEST_DAY, title: 'x', bodyMd: 'x'.repeat(200_000 + 1) }),
      ).code,
    ).toBe('INVALID_INPUT')
    expect(
      captureAppError(() =>
        documents.create({ id: 'doc-x', homeDay: TEST_DAY, title: 'x', bodyMd: '' }),
      ).code,
    ).toBe('INVALID_INPUT')
    expect(temp.db.prepare('SELECT COUNT(*) AS count FROM document').get()).toEqual({ count: 0 })
  })
})

describe('document.save：版本链与旧版本留档', () => {
  it('每次保存把旧版本写入 document_revision，document 行 version+1；detail 按 version 倒序', () => {
    const created = documents.create({ homeDay: TEST_DAY, title: '标题一', bodyMd: '正文一' })
    const second = documents.save({
      id: created.id,
      homeDay: TEST_DAY,
      title: '标题二',
      bodyMd: '正文二',
      expectedVersion: created.version,
    })
    expect(second).toMatchObject({ version: 2, title: '标题二', bodyMd: '正文二' })

    const third = documents.save({
      id: created.id,
      homeDay: TEST_DAY,
      title: '标题三',
      bodyMd: '正文三',
      expectedVersion: second.version,
    })
    expect(third.version).toBe(3)

    const detail = documents.detail(created.id)
    expect(detail.doc).toMatchObject({ version: 3, title: '标题三', bodyMd: '正文三' })
    expect(detail.revisions.map((revision) => revision.version)).toEqual([2, 1])
    expect(detail.revisions[0]).toMatchObject({
      docId: created.id,
      version: 2,
      title: '标题二',
      bodyMd: '正文二',
    })
    expect(detail.revisions[1]).toMatchObject({ version: 1, title: '标题一', bodyMd: '正文一' })
    for (const revision of detail.revisions) {
      expect(Number.isNaN(Date.parse(revision.savedAt))).toBe(false)
    }
  })

  it('版本过期 → STALE_VERSION + conflict 最新文档，库未变；homeDay 不可改', () => {
    const created = documents.create({ homeDay: TEST_DAY, title: 'v1', bodyMd: '正文 v1' })
    const second = documents.save({
      id: created.id,
      homeDay: TEST_DAY,
      title: 'v2',
      bodyMd: '正文 v2',
      expectedVersion: 1,
    })
    const stale = captureAppError(() =>
      documents.save({
        id: created.id,
        homeDay: TEST_DAY,
        title: '不该生效',
        bodyMd: '不该生效',
        expectedVersion: 1,
      }),
    )
    expect(stale.code).toBe('STALE_VERSION')
    expect(stale.conflict).toMatchObject({ id: created.id, version: 2, title: 'v2' })
    expect(
      temp.db.prepare('SELECT version, title FROM document WHERE id = ?').get(created.id),
    ).toEqual({ version: 2, title: 'v2' })
    // 失败的保存没有多写一条 revision。
    expect(documents.detail(created.id).revisions).toHaveLength(1)

    expect(
      captureAppError(() =>
        documents.save({
          id: created.id,
          homeDay: '2026-12-11',
          title: 'x',
          bodyMd: 'x',
          expectedVersion: second.version,
        }),
      ).code,
    ).toBe('INVALID_INPUT')
    expect(
      captureAppError(() =>
        documents.save({ id: created.id, homeDay: TEST_DAY, title: 'x', bodyMd: 'x' }),
      ).code,
    ).toBe('INVALID_INPUT')
    expect(
      captureAppError(() =>
        documents.save({
          id: 'missing-doc',
          homeDay: TEST_DAY,
          title: 'x',
          bodyMd: 'x',
          expectedVersion: 1,
        }),
      ).code,
    ).toBe('INVALID_INPUT')
  })
})

describe('document.archive：只归档，不动任何卡（R26）', () => {
  it('归档：archived=1、version+1；原白板卡原位保留；不产生 revision', () => {
    const created = documents.create({ homeDay: TEST_DAY, title: '要归档', bodyMd: '正文' })
    const placed = boards.placeDocument({
      day: TEST_DAY,
      docId: created.id,
      x: 0.1,
      y: 0.1,
      w: 0.2,
      h: 0.2,
    })

    const archived = documents.archive({ id: created.id, expectedVersion: created.version })
    expect(archived).toMatchObject({ archived: true, version: 2 })
    // 卡还在原位（R26）。
    const cards = boards.get(TEST_DAY).cards
    expect(cards).toHaveLength(1)
    expect(cards[0]).toMatchObject({ id: placed.id, docId: created.id, itemId: null })
    expect(cards[0].x).toBe(placed.x)
    // 归档不算一次「保存」，不写历史版本。
    expect(documents.detail(created.id).revisions).toEqual([])

    const stale = captureAppError(() =>
      documents.archive({ id: created.id, expectedVersion: 1 }),
    )
    expect(stale.code).toBe('STALE_VERSION')
    expect(stale.conflict).toMatchObject({ id: created.id, version: 2, archived: true })
  })

  it('detail：文档不存在 → INVALID_INPUT', () => {
    expect(captureAppError(() => documents.detail('missing-doc')).code).toBe('INVALID_INPUT')
  })
})
