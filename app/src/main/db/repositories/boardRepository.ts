import type { Database as SqliteDatabase } from 'better-sqlite3'

import type { BoardCardDto, Day } from '../../../shared/api'

/**
 * board / board_card 表仓储：只做 SQL 与 snake_case ↔ camelCase 映射。
 * 坐标夹紧、同卡幂等、版本冲突等业务规则在 services/boardService.ts。
 */

interface BoardCardRow {
  readonly id: string
  readonly board_day: Day
  readonly item_id: string | null
  readonly doc_id: string | null
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
  readonly z_order: number
  readonly version: number
}

const CARD_COLUMNS = 'id, board_day, item_id, doc_id, x, y, w, h, z_order, version'

function mapCardRow(row: BoardCardRow): BoardCardDto {
  return {
    id: row.id,
    boardDay: row.board_day,
    itemId: row.item_id,
    docId: row.doc_id,
    x: row.x,
    y: row.y,
    w: row.w,
    h: row.h,
    zOrder: row.z_order,
    version: row.version,
  }
}

/** 幂等建白板行（`board.get` / `board.place` 首访日期时调用）；返回是否本次新建。 */
export function ensureBoardRow(db: SqliteDatabase, day: Day, createdAt: string): boolean {
  const changes = db
    .prepare(
      `INSERT INTO board (day, created_at) VALUES (?, ?)
     ON CONFLICT (day) DO NOTHING`,
    )
    .run(day, createdAt).changes
  return changes > 0
}

/** 某日是否已有白板行（诊断 / 测试用）。 */
export function boardExists(db: SqliteDatabase, day: Day): boolean {
  const row = db.prepare('SELECT 1 AS found FROM board WHERE day = ?').get(day) as
    | { readonly found: number }
    | undefined
  return row !== undefined
}

/** 某日白板行（含 closed_at）；不存在返回 null。 */
export function findBoardRow(
  db: SqliteDatabase,
  day: Day,
): { readonly day: Day; readonly createdAt: string; readonly closedAt: string | null } | null {
  const row = db
    .prepare('SELECT day, created_at, closed_at FROM board WHERE day = ?')
    .get(day) as
    | { readonly day: Day; readonly created_at: string; readonly closed_at: string | null }
    | undefined
  return row === undefined
    ? null
    : { day: row.day, createdAt: row.created_at, closedAt: row.closed_at }
}

/**
 * 待跨日整理的板：`day < beforeDay` 且尚未 `closed_at`（每板只整理一次）。
 * 升序返回，保证多板积压时按时间顺序处理（来源日取较近的那次）。
 */
export function listUnsettledBoardDays(db: SqliteDatabase, beforeDay: Day): Day[] {
  const rows = db
    .prepare(
      `SELECT day FROM board
       WHERE day < ? AND closed_at IS NULL
       ORDER BY day ASC`,
    )
    .all(beforeDay) as Array<{ readonly day: Day }>
  return rows.map((row) => row.day)
}

/** 标记某日白板已整理（`closed_at = now`），返回受影响行数。 */
export function markBoardClosed(db: SqliteDatabase, day: Day, closedAt: string): number {
  return db.prepare('UPDATE board SET closed_at = ? WHERE day = ?').run(closedAt, day).changes
}

/** 某日板上的卡片对应事项（kind / 当前 status），跨日整理判定用。 */
export interface BoardCardItemEntry {
  readonly itemId: string
  readonly kind: 'plain' | 'task' | 'child' | 'repeat' | 'book'
  readonly status: 'pending' | 'in_progress' | 'done' | 'cancelled'
}

export function listCardItemEntries(db: SqliteDatabase, day: Day): BoardCardItemEntry[] {
  const rows = db
    .prepare(
      `SELECT i.id AS item_id, i.kind AS kind, i.status AS status
       FROM board_card bc
       JOIN item i ON i.id = bc.item_id
       WHERE bc.board_day = ?
         AND bc.item_id IS NOT NULL
       ORDER BY bc.z_order ASC, bc.id ASC`,
    )
    .all(day) as Array<{
    readonly item_id: string
    readonly kind: BoardCardItemEntry['kind']
    readonly status: BoardCardItemEntry['status']
  }>
  return rows.map((row) => ({ itemId: row.item_id, kind: row.kind, status: row.status }))
}

/** 某日白板上的卡片快照，按 z_order, id 稳定排序。 */
export function listCards(db: SqliteDatabase, day: Day): BoardCardDto[] {
  const rows = db
    .prepare(
      `SELECT ${CARD_COLUMNS} FROM board_card
       WHERE board_day = ?
       ORDER BY z_order ASC, id ASC`,
    )
    .all(day) as BoardCardRow[]
  return rows.map(mapCardRow)
}

/** 按 (日期, 事项) 找该日摆放；不存在返回 null。 */
export function findCardByDayAndItem(
  db: SqliteDatabase,
  day: Day,
  itemId: string,
): BoardCardDto | null {
  const row = db
    .prepare(`SELECT ${CARD_COLUMNS} FROM board_card WHERE board_day = ? AND item_id = ?`)
    .get(day, itemId) as BoardCardRow | undefined
  return row === undefined ? null : mapCardRow(row)
}

/** 按 (日期, 文档) 找该日文档卡；不存在返回 null（同日同文档幂等摆放用）。 */
export function findCardByDayAndDoc(
  db: SqliteDatabase,
  day: Day,
  docId: string,
): BoardCardDto | null {
  const row = db
    .prepare(`SELECT ${CARD_COLUMNS} FROM board_card WHERE board_day = ? AND doc_id = ?`)
    .get(day, docId) as BoardCardRow | undefined
  return row === undefined ? null : mapCardRow(row)
}

/** 按卡片 id 取最新卡；不存在返回 null。 */
export function findCardById(db: SqliteDatabase, cardId: string): BoardCardDto | null {
  const row = db
    .prepare(`SELECT ${CARD_COLUMNS} FROM board_card WHERE id = ?`)
    .get(cardId) as BoardCardRow | undefined
  return row === undefined ? null : mapCardRow(row)
}

/** 该日下一个层序值 = 最大 z_order + 1（空板从 0 开始）。 */
export function nextZOrder(db: SqliteDatabase, day: Day): number {
  const row = db
    .prepare(
      'SELECT COALESCE(MAX(z_order), -1) + 1 AS next_order FROM board_card WHERE board_day = ?',
    )
    .get(day) as { readonly next_order: number }
  return row.next_order
}

/** 该日已有卡片数量（重复任务瀑布布局的起始序号用）。 */
export function countCardsOnBoard(db: SqliteDatabase, day: Day): number {
  const row = db
    .prepare('SELECT COUNT(*) AS count FROM board_card WHERE board_day = ?')
    .get(day) as { readonly count: number }
  return row.count
}

export interface InsertCardParams {
  readonly id: string
  readonly day: Day
  readonly itemId: string | null
  readonly docId: string | null
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
  readonly zOrder: number
}

/** 插入摆放（version 从 1 开始；事项卡 `itemId` 非空、文档卡 `docId` 非空），返回落库后的卡片。 */
export function insertCard(db: SqliteDatabase, params: InsertCardParams): BoardCardDto {
  db.prepare(
    `INSERT INTO board_card (id, board_day, item_id, doc_id, x, y, w, h, z_order, version)
     VALUES (@id, @day, @itemId, @docId, @x, @y, @w, @h, @zOrder, 1)`,
  ).run({
    id: params.id,
    day: params.day,
    itemId: params.itemId,
    docId: params.docId,
    x: params.x,
    y: params.y,
    w: params.w,
    h: params.h,
    zOrder: params.zOrder,
  })
  const inserted = findCardById(db, params.id)
  if (inserted === null) throw new Error('插入白板卡后未能读回，数据库状态异常')
  return inserted
}

export interface UpdateCardPositionParams {
  readonly cardId: string
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
  readonly expectedVersion: number
}

/** 乐观并发更新坐标与尺寸：`WHERE id=? AND version=?`，返回受影响行数。 */
export function updateCardPosition(db: SqliteDatabase, params: UpdateCardPositionParams): number {
  return db
    .prepare(

      `UPDATE board_card
       SET x = @x, y = @y, w = @w, h = @h, version = version + 1
       WHERE id = @cardId AND version = @expectedVersion`,
    )
    .run({
      cardId: params.cardId,
      x: params.x,
      y: params.y,
      w: params.w,
      h: params.h,
      expectedVersion: params.expectedVersion,
    }).changes
}

export interface UpdateCardSizeParams {
  readonly cardId: string
  readonly w: number
  readonly h: number
  readonly expectedVersion: number
}

/** 只改尺寸 `w/h` 并 `version+1`（x/y、目标、z_order 都不动）；乐观并发。 */
export function updateCardSize(db: SqliteDatabase, params: UpdateCardSizeParams): number {
  return db
    .prepare(
      `UPDATE board_card
       SET w = @w, h = @h, version = version + 1
       WHERE id = @cardId AND version = @expectedVersion`,
    )
    .run(params).changes
}

/** 删除某日某事项的摆放（事项本身保留），返回受影响行数。 */
export function deleteCardByDayAndItem(
  db: SqliteDatabase,
  day: Day,
  itemId: string,
): number {
  return db
    .prepare('DELETE FROM board_card WHERE board_day = ? AND item_id = ?')
    .run(day, itemId).changes
}

/**
 * 删除某事项在**所有日期**的摆放（永久删除级联用；重复实例/多日摆放都要清）。
 * 返回受影响行数。
 */
export function deleteCardsByItemId(db: SqliteDatabase, itemId: string): number {
  return db.prepare('DELETE FROM board_card WHERE item_id = ?').run(itemId).changes
}

/** 该事项当前被摆放在哪些日期（升序）。用于"删除任务前先移出各日卡片"。 */
export function listCardDaysByItem(db: SqliteDatabase, itemId: string): Day[] {
  const rows = db
    .prepare('SELECT board_day FROM board_card WHERE item_id = ? ORDER BY board_day ASC')
    .all(itemId) as Array<{ readonly board_day: Day }>
  return rows.map((row) => row.board_day)
}

/** 删除某日某文档的文档卡（文档本身与版本历史不动），返回受影响行数（0 也视为成功）。 */
export function deleteCardByDayAndDoc(
  db: SqliteDatabase,
  day: Day,
  docId: string,
): number {
  return db
    .prepare('DELETE FROM board_card WHERE board_day = ? AND doc_id = ?')
    .run(day, docId).changes
}

/**
 * 删除某文档在**所有日期**的文档卡（将来删除共享正文时用；本波不删除文档）。
 * 返回受影响行数。
 */
export function deleteCardsByDocId(db: SqliteDatabase, docId: string): number {
  return db.prepare('DELETE FROM board_card WHERE doc_id = ?').run(docId).changes
}
