import type { Database as SqliteDatabase } from 'better-sqlite3'

import type { CreateLinkedNoteInput, ItemDto, LinkedNotesDto } from '../../shared/api'
import { throwAppError } from '../../shared/validation'
import { withImmediateTransaction } from '../db/connection'
import { findFixedEventById } from '../db/repositories/eventRepository'
import {
  deleteEventNote,
  insertEventNote,
  listNotesForEvent,
} from '../db/repositories/eventNoteRepository'
import { findItemById, linkCandidates } from '../db/repositories/itemRepository'
import type { Clock } from './clock'
import { createLinkedItemWithinTransaction } from './itemService'

/**
 * 日程联建便签服务（R23）：
 * - `linkedNotes`：某固定日程的便签（**原样返回含 archived**，按 created_at,item_id 升序）；
 * - `createLinkedNote`：**同一事务**创建 plain/task 便签（收入便签框、不自动上板）并关联；
 * - `unlinkNote`：只删关联行（未关联幂等），**绝不删 item**；日程/事项不存在 → INVALID_INPUT。
 * 删除日程（calendar.deleteEvent）只清理关联行，不删 item（迁移层只对 event_note 级联）。
 */

export interface EventNoteService {
  linkCandidates(input: { query: string }): ItemDto[]
  linkNote(input: { eventId: string; itemId: string }): void
  linkedNotes(input: { eventId: string }): LinkedNotesDto
  createLinkedNote(input: CreateLinkedNoteInput): ItemDto
  unlinkNote(input: { eventId: string; itemId: string }): void
}

export interface EventNoteServiceDeps {
  readonly db: SqliteDatabase
  readonly clock: Clock
}

export function createEventNoteService({ db, clock }: EventNoteServiceDeps): EventNoteService {
  function requireEvent(eventId: string): void {
    if (findFixedEventById(db, eventId) === null) {
      throwAppError('INVALID_INPUT', '日程不存在，可能已被删除，请刷新后重试', false)
    }
  }

  return {
    linkCandidates({ query }) {
      return linkCandidates(db, query)
    },
    linkNote({ eventId, itemId }) {
      withImmediateTransaction(db, () => {
        requireEvent(eventId)
        const note = findItemById(db, itemId)
        if (!note || note.archived || !['plain', 'task'].includes(note.kind)) {
          throwAppError('INVALID_INPUT', '请选择未归档的普通便签或独立任务', false)
        }
        if (note.linkedEventId === eventId) return
        if (note.linkedEventId) throwAppError('INVALID_INPUT', '便签已关联其他日程，请先解除原关联', false)
        insertEventNote(db, eventId, itemId, clock.now().toISOString())
      })
    },
    linkedNotes(input) {
      requireEvent(input.eventId)
      // 原样返回（含 archived=true 的便签）：联建关系与归档状态无关。
      return { eventId: input.eventId, notes: listNotesForEvent(db, input.eventId) }
    },

    createLinkedNote(input) {
      if (input.kind !== 'plain' && input.kind !== 'task') {
        throwAppError('INVALID_INPUT', '联建便签只允许 plain 或 task 类型', false)
      }
      requireEvent(input.eventId)
      return withImmediateTransaction(db, () => {
        const item = createLinkedItemWithinTransaction(db, clock, {
          kind: input.kind,
          title: input.title,
          bodyMd: input.bodyMd,
        })
        insertEventNote(db, input.eventId, item.id, clock.now().toISOString())
        return item
      })
    },

    unlinkNote(input) {
      requireEvent(input.eventId)
      if (findItemById(db, input.itemId) === null) {
        throwAppError('INVALID_INPUT', '要解除关联的便签不存在，可能已被永久删除', false)
      }
      // 只删关联行；未关联时 changes=0 也算成功（幂等）。item 永远不动。
      withImmediateTransaction(db, () => {
        deleteEventNote(db, input.eventId, input.itemId)
      })
    },
  }
}
