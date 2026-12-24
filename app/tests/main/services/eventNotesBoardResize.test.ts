import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { createItemActivityService } from '../../../src/main/services/transitionService'
import type { AppError } from '../../../src/shared/api'
import { AppErrorException } from '../../../src/shared/validation'
import { createBoardService, type BoardService } from '../../../src/main/services/boardService'
import {
  createCalendarService,
  type CalendarService,
} from '../../../src/main/services/calendarService'
import { createDocumentService, type DocumentService } from '../../../src/main/services/documentService'
import { createEventNoteService, type EventNoteService } from '../../../src/main/services/eventNoteService'
import { createItemService, type ItemService } from '../../../src/main/services/itemService'
import { createTempDatabase, TEST_DAY, type TempDatabase } from '../helpers/database'

/**
 * P1z：日程联建便签（R23）+ 卡片缩放。
 * 硬断言：
 * - 删除日程后联建便签仍在且可查（item 不随日程删除；只清关联行）；
 * - resize 后 x/y 不变、w/h 夹在板内（x+w<=1、y+h<=1）。
 */

let temp: TempDatabase
let items: ItemService
let boards: BoardService
let calendar: CalendarService
let documents: DocumentService
let eventNotes: EventNoteService

beforeEach(async () => {
  temp = await createTempDatabase()
  items = createItemService({ db: temp.db, clock: temp.clock })
  boards = createBoardService({ db: temp.db, clock: temp.clock })
  calendar = createCalendarService({ db: temp.db })
  documents = createDocumentService({ db: temp.db, clock: temp.clock })
  eventNotes = createEventNoteService({ db: temp.db, clock: temp.clock })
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

function createEvent(title = '联建测试日程') {
  return calendar.saveEvent({ eventDay: TEST_DAY, title, allDay: true })
}

function count(table: string): number {
  return (temp.db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get() as { count: number }).count
}

describe('event.linkedNotes / createLinkedNote', () => {
  it('已有任务可双向查看，重复关联幂等，不能抢占其它日程的便签', () => {
    const event = createEvent()
    const other = createEvent('其他日程')
    const item = items.createTask({title:'准备报告',dueDay:TEST_DAY,dueTime:'17:30'})
    const activity = createItemActivityService({db: temp.db, clock:temp.clock})
    const card = boards.place({day:TEST_DAY,itemId:item.id,x:.1,y:.2,w:.25,h:.3})
    expect(eventNotes.linkCandidates({query:'报告'}).map(row => row.id)).toEqual([item.id])
    const link = {eventId:event.id,itemId:item.id}
    eventNotes.linkNote(link)
    eventNotes.linkNote(link)
    expect(eventNotes.linkCandidates({query:'报告'})).toEqual([])
    expect(eventNotes.linkedNotes({eventId:event.id}).notes).toMatchObject([{id:item.id,dueTime:'17:30'}])
    expect(activity.detail(item.id).linkedEvent?.id).toBe(event.id)
    expect(boards.get(TEST_DAY).items[0].linkedEventId).toBe(event.id)
    expect(captureAppError(()=>eventNotes.linkNote({...link,eventId:other.id})).code).toBe('INVALID_INPUT')
    eventNotes.unlinkNote(link)
    expect(activity.detail(item.id).linkedEvent).toBeUndefined()
    expect(boards.get(TEST_DAY).cards).toEqual([card])
    eventNotes.linkNote(link)
    calendar.deleteEvent({id:event.id,expectedVersion:event.version})
    expect(boards.get(TEST_DAY).items[0].linkedEventId).toBeUndefined()
    expect(boards.get(TEST_DAY).items[0].dueTime).toBe('17:30')
  })

  it('无关联返回空数组；plain 便签收入便签框且不自动上板，可被 linkedNotes 查到', () => {
    const event = createEvent()
    expect(eventNotes.linkedNotes({ eventId: event.id })).toEqual({ eventId: event.id, notes: [] })

    const note = eventNotes.createLinkedNote({
      eventId: event.id,
      kind: 'plain',
      bodyMd: '联建正文',
    })
    expect(note).toMatchObject({ kind: 'plain', bodyMd: '联建正文', status: 'pending', archived: false })

    const listed = eventNotes.linkedNotes({ eventId: event.id })
    expect(listed.notes.map((item) => item.id)).toEqual([note.id])
    // 收入便签框：出现在当天的 tray 中。
    expect(items.listTray(TEST_DAY).map((item) => item.id)).toContain(note.id)
    // 不自动上板。
    expect(boards.get(TEST_DAY).cards).toEqual([])
  })

  it('task 便签：title trim、kind=task、收入便签框；空 title → INVALID_INPUT', () => {
    const event = createEvent()
    const task = eventNotes.createLinkedNote({
      eventId: event.id,
      kind: 'task',
      title: '  联建任务  ',
      bodyMd: '任务正文',
    })
    expect(task).toMatchObject({ kind: 'task', title: '联建任务', status: 'pending' })
    expect(items.listTray(TEST_DAY).map((item) => item.id)).toContain(task.id)

    expect(
      captureAppError(() =>
        eventNotes.createLinkedNote({ eventId: event.id, kind: 'task', title: '   ' }),
      ).code,
    ).toBe('INVALID_INPUT')
    expect(
      captureAppError(() =>
        eventNotes.createLinkedNote({
          eventId: event.id,
          kind: 'book' as 'plain',
          bodyMd: 'x',
        }),
      ).code,
    ).toBe('INVALID_INPUT')
  })

  it('日程不存在 → INVALID_INPUT（linkedNotes / createLinkedNote / unlinkNote 都一样）', () => {
    expect(captureAppError(() => eventNotes.linkedNotes({ eventId: 'missing' })).code).toBe(
      'INVALID_INPUT',
    )
    expect(
      captureAppError(() => eventNotes.createLinkedNote({ eventId: 'missing', kind: 'plain', bodyMd: 'x' }))
        .code,
    ).toBe('INVALID_INPUT')
    expect(
      captureAppError(() => eventNotes.unlinkNote({ eventId: 'missing', itemId: 'x' })).code,
    ).toBe('INVALID_INPUT')
  })

  it('linkedNotes 按 created_at, item_id 升序；原样返回含 archived 的便签', () => {
    const event = createEvent()
    const a = eventNotes.createLinkedNote({ eventId: event.id, kind: 'plain', bodyMd: 'A' })
    const b = eventNotes.createLinkedNote({ eventId: event.id, kind: 'plain', bodyMd: 'B' })
    const c = eventNotes.createLinkedNote({ eventId: event.id, kind: 'plain', bodyMd: 'C' })

    // 固定时钟导致同一 created_at：按 item_id 升序兜底。
    const sortedIds = [a.id, b.id, c.id].sort()
    expect(eventNotes.linkedNotes({ eventId: event.id }).notes.map((item) => item.id)).toEqual(sortedIds)

    // 修改一条关联时间，验证 created_at 优先。
    temp.db
      .prepare('UPDATE event_note SET created_at = ? WHERE event_id = ? AND item_id = ?')
      .run('2026-12-10T00:00:00.000Z', event.id, c.id)
    expect(eventNotes.linkedNotes({ eventId: event.id }).notes[0].id).toBe(c.id)

    // 归档便签仍原样返回（archived=true）。
    temp.db.prepare('UPDATE item SET archived = 1, status = ?, version = version + 1 WHERE id = ?').run('done', a.id)
    const archivedNote = eventNotes.linkedNotes({ eventId: event.id }).notes.find((item) => item.id === a.id)
    expect(archivedNote?.archived).toBe(true)
    expect(archivedNote?.status).toBe('done')
  })
})

describe('event.unlinkNote / calendar.deleteEvent', () => {
  it('unlink 只删关联、不删便签，未关联幂等；删除日程后便签仍在且可查（硬断言）', () => {
    const event = createEvent()
    const note = eventNotes.createLinkedNote({ eventId: event.id, kind: 'plain', bodyMd: '要保留的便签' })
    expect(count('event_note')).toBe(1)

    eventNotes.unlinkNote({ eventId: event.id, itemId: note.id })
    expect(count('event_note')).toBe(0)
    // 未关联幂等：再解除一次仍成功。
    eventNotes.unlinkNote({ eventId: event.id, itemId: note.id })
    // 便签本体保留、仍在便签框。
    expect(items.listTray(TEST_DAY).map((item) => item.id)).toContain(note.id)

    // 重新关联，然后删除日程：关联行清掉，但便签（item）保留且可查。
    const second = createEvent('会被删除的日程')
    eventNotes.createLinkedNote({ eventId: second.id, kind: 'task', title: '随日程保留的任务' })
    const linkedBefore = eventNotes.linkedNotes({ eventId: second.id }).notes
    expect(linkedBefore).toHaveLength(1)

    calendar.deleteEvent({ id: second.id, expectedVersion: second.version })
    expect(count('fixed_event')).toBe(1) // 只剩第一个日程
    expect(temp.db.prepare('SELECT id FROM fixed_event WHERE id = ?').get(second.id)).toBeUndefined()
    // 关联行随日程清理，便签本身仍在（硬断言）。
    expect(count('event_note')).toBe(0)
    const kept = items.listTray(TEST_DAY).find((item) => item.id === linkedBefore[0].id)
    expect(kept).toMatchObject({ id: linkedBefore[0].id, title: '随日程保留的任务' })
    expect(activityDetailExists(linkedBefore[0].id)).toBe(true)
  })

  it('unlink 的 item 不存在 → INVALID_INPUT，且日程本身不受影响', () => {
    const event = createEvent()
    expect(
      captureAppError(() => eventNotes.unlinkNote({ eventId: event.id, itemId: 'missing-item' })).code,
    ).toBe('INVALID_INPUT')
    expect(temp.db.prepare('SELECT id FROM fixed_event WHERE id = ?').get(event.id)).toEqual({
      id: event.id,
    })
  })
})

/** 便签本体存在性（用 tray 之外的通用读模型：item 行还在）。 */
function activityDetailExists(itemId: string): boolean {
  return temp.db.prepare('SELECT id FROM item WHERE id = ?').get(itemId) !== undefined
}

describe('board.resizeCard：只改尺寸、夹在板内', () => {
  it('resize 后 x/y 不变、w/h 夹紧到 x+w<=1、y+h<=1；版本+1，目标/层级不变', () => {
    const item = items.createTask({ title: '缩放任务' })
    const card = boards.place({ day: TEST_DAY, itemId: item.id, x: 0.2, y: 0.1, w: 0.3, h: 0.3 })

    const resized = boards.resize({ cardId: card.id, w: 2, h: 2, expectedVersion: card.version })

    expect(resized.x).toBe(card.x)
    expect(resized.y).toBe(card.y)
    expect(resized.x + resized.w).toBeLessThanOrEqual(1 + 1e-9)
    expect(resized.y + resized.h).toBeLessThanOrEqual(1 + 1e-9)
    expect(resized.w).toBeCloseTo(0.8, 6) // 1 - 0.2
    expect(resized.h).toBeCloseTo(0.9, 6) // 1 - 0.1
    expect(resized.version).toBe(card.version + 1)
    expect(resized.itemId).toBe(card.itemId)
    expect(resized.zOrder).toBe(card.zOrder)

    // 缩小回明确尺寸：直接生效。
    const smaller = boards.resize({ cardId: card.id, w: 0.1, h: 0.2, expectedVersion: resized.version })
    expect(smaller).toMatchObject({ x: card.x, y: card.y, w: 0.1, h: 0.2, version: resized.version + 1 })
  })

  it('resize 版本不符 → STALE_VERSION + conflict 最新卡，库未变；超出只夹紧不报错', () => {
    const item = items.createTask({ title: '版本冲突任务' })
    const card = boards.place({ day: TEST_DAY, itemId: item.id, x: 0.5, y: 0.5, w: 0.2, h: 0.2 })
    const error = captureAppError(() =>
      boards.resize({ cardId: card.id, w: 0.3, h: 0.3, expectedVersion: card.version + 5 }),
    )
    expect(error.code).toBe('STALE_VERSION')
    expect(error.conflict).toMatchObject({ id: card.id, w: 0.2, h: 0.2, version: card.version })
    const unchanged = boards.get(TEST_DAY).cards.find((row) => row.id === card.id)
    expect(unchanged).toMatchObject({ w: 0.2, h: 0.2, version: card.version })

    // 同一时刻: x=0.5 → 宽最多 0.5；请求 0.9 被夹紧而非报错。
    const clamped = boards.resize({ cardId: card.id, w: 0.9, h: 0.9, expectedVersion: card.version })
    expect(clamped.w).toBeCloseTo(0.5, 6)
    expect(clamped.h).toBeCloseTo(0.5, 6)
    expect(clamped.x).toBe(0.5)
    expect(clamped.y).toBe(0.5)
  })

  it('文档卡同样适用；非正宽高/不存在卡片 → INVALID_INPUT', () => {
    const doc = documents.create({ homeDay: TEST_DAY, title: '缩放文档', bodyMd: '正文' })
    const card = boards.placeDocument({ day: TEST_DAY, docId: doc.id, x: 0.1, y: 0.2, w: 0.2, h: 0.2 })
    const resized = boards.resize({ cardId: card.id, w: 0.7, h: 0.6, expectedVersion: card.version })
    expect(resized).toMatchObject({ docId: doc.id, itemId: null, x: 0.1, y: 0.2, w: 0.7, h: 0.6 })

    expect(
      captureAppError(() => boards.resize({ cardId: card.id, w: 0, h: 0.2, expectedVersion: resized.version }))
        .code,
    ).toBe('INVALID_INPUT')
    expect(
      captureAppError(() => boards.resize({ cardId: 'missing-card', w: 0.2, h: 0.2, expectedVersion: 1 }))
        .code,
    ).toBe('INVALID_INPUT')
  })
})
