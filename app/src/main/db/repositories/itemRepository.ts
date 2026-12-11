import type { Database as SqliteDatabase } from 'better-sqlite3'

import type { Day, ItemDto, ItemKind, TaskStatus } from '../../../shared/api'

/**
 * item 表仓储：只做 SQL 与 snake_case ↔ camelCase 映射，不嵌业务规则。
 * 事务边界由 services 层用 `withImmediateTransaction` 决定。
 */

interface ItemRow {
  readonly id: string
  readonly kind: ItemKind
  readonly title: string
  readonly body_md: string
  readonly version: number
  readonly origin_day: Day
  readonly due_day: Day | null
  readonly priority: number
  readonly estimate_min: number | null
  readonly status: TaskStatus
  readonly archived: number
  readonly tray_order: number
  readonly parent_id: string | null
}

const ITEM_COLUMNS = `
  id, kind, title, body_md, version, origin_day, due_day, priority, estimate_min,
  status, archived, tray_order, parent_id
`

/** 与 board_card JOIN 时使用限定列名，避免 id 等同名列歧义。 */
const ITEM_COLUMNS_QUALIFIED = `
  item.id, item.kind, item.title, item.body_md, item.version, item.origin_day, item.due_day,
  item.priority, item.estimate_min, item.status, item.archived, item.tray_order, item.parent_id
`

function mapItemRow(row: ItemRow): ItemDto {
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    bodyMd: row.body_md,
    version: row.version,
    originDay: row.origin_day,
    dueDay: row.due_day,
    priority: row.priority,
    // estimate_min 是「未设置 = NULL」的可空整数分钟；NULL 必须保持 null，不能变 0。
    estimateMin: row.estimate_min,
    status: row.status,
    archived: row.archived === 1,
    trayOrder: row.tray_order,
    parentId: row.parent_id,
  }
}

/** 按 id 取事项；不存在返回 null。 */
export function findItemById(db: SqliteDatabase, itemId: string): ItemDto | null {
  const row = db
    .prepare(`SELECT ${ITEM_COLUMNS} FROM item WHERE id = ?`)
    .get(itemId) as ItemRow | undefined
  return row === undefined ? null : mapItemRow(row)
}

/** 便签框下一项的排序值 = 当前最大 tray_order + 1（空表从 1 开始）。 */
export function nextTrayOrder(db: SqliteDatabase): number {
  const row = db
    .prepare('SELECT COALESCE(MAX(tray_order), 0) + 1 AS next_order FROM item')
    .get() as { readonly next_order: number }
  return row.next_order
}

export interface InsertPlainNoteParams {
  readonly id: string
  readonly bodyMd: string
  readonly originDay: Day
  readonly trayOrder: number
}

/**
 * 插入一张普通便签（其余列走迁移默认值：kind/title/status/archived/version）。
 */
export function insertPlainNote(db: SqliteDatabase, params: InsertPlainNoteParams): void {
  db.prepare(
    `INSERT INTO item (id, kind, body_md, origin_day, tray_order)
     VALUES (@id, 'plain', @bodyMd, @originDay, @trayOrder)`,
  ).run({
    id: params.id,
    bodyMd: params.bodyMd,
    originDay: params.originDay,
    trayOrder: params.trayOrder,
  })
}

export interface InsertTaskParams {
  readonly id: string
  readonly title: string
  readonly bodyMd: string
  readonly originDay: Day
  readonly dueDay: Day | null
  readonly priority: number
  readonly estimateMin: number | null
  readonly trayOrder: number
}

/**
 * 插入一张独立任务（kind=task）。
 * `status='pending'`、`archived=0`、`version=1` 走迁移默认值：
 * item 表 0001 已建 `kind/status/archived/version` 默认值，不加迁移。
 */
export function insertTask(db: SqliteDatabase, params: InsertTaskParams): void {
  db.prepare(
    `INSERT INTO item
       (id, kind, title, body_md, origin_day, due_day, priority, estimate_min, tray_order)
     VALUES
       (@id, 'task', @title, @bodyMd, @originDay, @dueDay, @priority, @estimateMin, @trayOrder)`,
  ).run({
    id: params.id,
    title: params.title,
    bodyMd: params.bodyMd,
    originDay: params.originDay,
    dueDay: params.dueDay,
    priority: params.priority,
    estimateMin: params.estimateMin,
    trayOrder: params.trayOrder,
  })
}

/**
 * 便签框读取：排除便签本（整本不上板）、已归档项，以及所选日期已在板上的事项。
 * 排序：tray_order, id（新收纳项排末）。
 */
export function listTrayItems(db: SqliteDatabase, day: Day): ItemDto[] {
  const rows = db
    .prepare(
      `SELECT ${ITEM_COLUMNS} FROM item
       WHERE kind <> 'book'
         AND archived = 0
         AND NOT EXISTS (
           SELECT 1 FROM board_card
           WHERE board_card.board_day = @day AND board_card.item_id = item.id
         )
       ORDER BY tray_order ASC, id ASC`,
    )
    .all({ day }) as ItemRow[]
  return rows.map(mapItemRow)
}

/**
 * 某日白板上全部卡片对应的事项（按卡片 z_order,id 排序，与 cards 同序；
 * UNIQUE(board_day,item_id) 保证每事项每天至多一张卡，因此天然去重）。
 * 供 `board.get` 快照附带卡片正文，避免 renderer 再逐项查询。
 */
export function listItemsOnBoard(db: SqliteDatabase, day: Day): ItemDto[] {
  const rows = db
    .prepare(
      `SELECT ${ITEM_COLUMNS_QUALIFIED} FROM item
       JOIN board_card ON board_card.item_id = item.id
       WHERE board_card.board_day = ?
       ORDER BY board_card.z_order ASC, board_card.id ASC`,
    )
    .all(day) as ItemRow[]
  return rows.map(mapItemRow)
}

/** 收纳（从白板移除）后把事项重新排到框末；返回受影响行数。 */
export function updateTrayOrder(db: SqliteDatabase, itemId: string, trayOrder: number): number {
  return db
    .prepare('UPDATE item SET tray_order = ? WHERE id = ?')
    .run(trayOrder, itemId).changes
}

export interface UpdateItemStateParams {
  readonly itemId: string
  readonly status: TaskStatus
  readonly archived: boolean
  readonly expectedVersion: number
}

/**
 * 状态变更落库：同事务更新 status / archived 并 `version+1`。
 * `WHERE id=? AND version=?` 做乐观并发（服务层先读校验，这里兜底）。
 */
export function updateItemState(db: SqliteDatabase, params: UpdateItemStateParams): number {
  return db
    .prepare(
      `UPDATE item
       SET status = @status, archived = @archived, version = version + 1
       WHERE id = @itemId AND version = @expectedVersion`,
    )
    .run({
      itemId: params.itemId,
      status: params.status,
      archived: params.archived ? 1 : 0,
      expectedVersion: params.expectedVersion,
    }).changes
}
