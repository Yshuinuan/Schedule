import type { Database as SqliteDatabase } from 'better-sqlite3'

import type { ItemDto } from '../../../shared/api'
import { mapItemRowToDto } from './itemRepository'

/**
 * `event_note` 仓储（R23 日程联建便签）：
 * - 只做关联行的增删查与 item 的 JOIN 映射；
 * - 便签本体永远在 `item` 表，解除关联/删除日程都不删除 item 行。
 */

const ITEM_COLUMNS_FROM_EVENT_NOTE = [
  'item.id AS id',
  'item.kind AS kind',
  'item.title AS title',
  'item.body_md AS body_md',
  'item.version AS version',
  'item.origin_day AS origin_day',
  'item.due_day AS due_day',
  'item.due_time AS due_time',
  'item.priority AS priority',
  'item.estimate_min AS estimate_min',
  'item.status AS status',
  'item.archived AS archived',
  'item.tray_order AS tray_order',
  'item.parent_id AS parent_id',
  'item.series_id AS series_id',
  'item.returned_from_day AS returned_from_day',
].join(', ')

/** 关联一个便签到日程（主键 (event_id,item_id)；item_id 唯一索引由迁移保证）。 */
export function insertEventNote(
  db: SqliteDatabase,
  eventId: string,
  itemId: string,
  createdAt: string,
): void {
  db.prepare('INSERT INTO event_note (event_id, item_id, created_at) VALUES (?, ?, ?)').run(
    eventId,
    itemId,
    createdAt,
  )
}

/** 解除关联；未关联时返回 0（幂等）。 */
export function deleteEventNote(
  db: SqliteDatabase,
  eventId: string,
  itemId: string,
): number {
  return db
    .prepare('DELETE FROM event_note WHERE event_id = ? AND item_id = ?')
    .run(eventId, itemId).changes
}

/** 某日程的联建便签（JOIN item 原样返回，**包含已归档**）；按 created_at, item_id 升序。 */
export function listNotesForEvent(db: SqliteDatabase, eventId: string): ItemDto[] {
  const rows = db
    .prepare(
      `SELECT ${ITEM_COLUMNS_FROM_EVENT_NOTE}
       FROM event_note en
       JOIN item ON item.id = en.item_id
       WHERE en.event_id = ?
       ORDER BY en.created_at ASC, en.item_id ASC`,
    )
    .all(eventId) as Array<Record<string, unknown>>
  return rows.map((row) => mapItemRowToDto(row as never))
}
