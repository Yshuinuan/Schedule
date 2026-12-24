import type { Database as SqliteDatabase } from 'better-sqlite3'

import type { Day, ItemDto, ItemKind, SchedulableItemDto, TaskStatus, UpdateContentInput } from '../../../shared/api'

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
  readonly due_time: string | null
  readonly priority: number
  readonly estimate_min: number | null
  readonly status: TaskStatus
  readonly archived: number
  readonly tray_order: number
  readonly parent_id: string | null
  readonly series_id: string | null
  readonly linked_event_id?: string | null
  readonly returned_from_day: Day | null
}

const ITEM_COLUMNS = `
  id, kind, title, body_md, version, origin_day, due_day, due_time, priority, estimate_min,
  status, archived, tray_order, parent_id, series_id, returned_from_day,
  (SELECT event_id FROM event_note WHERE item_id = item.id) AS linked_event_id
`

/** 其它仓储需要 JOIN item 时复用的列清单与行映射（保持 snake_case 边界只在这里）。 */
export { ITEM_COLUMNS as ITEM_SELECT_COLUMNS, mapItemRow as mapItemRowToDto }

/** 与 board_card JOIN 时使用限定列名，避免 id 等同名列歧义。 */
const ITEM_COLUMNS_QUALIFIED = `
  item.id, item.kind, item.title, item.body_md, item.version, item.origin_day, item.due_day, item.due_time,
  item.priority, item.estimate_min, item.status, item.archived, item.tray_order, item.parent_id,
  item.series_id, item.returned_from_day,
  (SELECT event_id FROM event_note WHERE item_id = item.id) AS linked_event_id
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
    ...(row.due_time ? { dueTime: row.due_time } : {}),
    priority: row.priority,
    // estimate_min 是「未设置 = NULL」的可空整数分钟；NULL 必须保持 null，不能变 0。
    estimateMin: row.estimate_min,
    status: row.status,
    archived: row.archived === 1,
    trayOrder: row.tray_order,
    parentId: row.parent_id,
    // 仅 kind='repeat' 有值；其它事项为 null。
    seriesId: row.series_id,
    // 跨日整理把未完成独立任务放回框时写入的来源日；未整理过为 null。
    returnedFromDay: row.returned_from_day,
    ...(row.linked_event_id ? { linkedEventId: row.linked_event_id } : {}),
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
  readonly dueTime?: string | null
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
       (id, kind, title, body_md, origin_day, due_day, due_time, priority, estimate_min, tray_order)
     VALUES
       (@id, 'task', @title, @bodyMd, @originDay, @dueDay, @dueTime, @priority, @estimateMin, @trayOrder)`,
  ).run({
    id: params.id,
    title: params.title,
    bodyMd: params.bodyMd,
    originDay: params.originDay,
    dueDay: params.dueDay,
    dueTime: params.dueTime ?? null,
    priority: params.priority,
    estimateMin: params.estimateMin,
    trayOrder: params.trayOrder,
  })
}

/**
 * 便签框读取：排除便签本与子任务（子任务只属于本内）、重复实例（只出现在板上）、
 * 已归档项，以及仍在使用的板卡。独立任务已整理的历史卡不占用便签框；
 * 普通便签仍按全部日期去重。排序：tray_order, id（新收纳项排末）。
 */
export function listTrayItems(db: SqliteDatabase): ItemDto[] {
  const rows = db
    .prepare(
      `SELECT ${ITEM_COLUMNS} FROM item
       WHERE kind NOT IN ('book', 'child', 'repeat')
         AND archived = 0
         AND NOT EXISTS (
           SELECT 1 FROM board_card AS card JOIN board ON board.day = card.board_day
           WHERE card.item_id = item.id
             AND (item.kind <> 'task' OR item.status IN ('done', 'cancelled')
               OR item.returned_from_day IS NULL OR card.board_day > item.returned_from_day
               OR board.closed_at IS NULL)
         )
       ORDER BY tray_order ASC, id ASC`,
    )
    .all() as ItemRow[]
  return rows.map(mapItemRow)
}

export function linkCandidates(db: SqliteDatabase, query: string): ItemDto[] {
  const rows = db.prepare(
    `SELECT ${ITEM_COLUMNS} FROM item
     WHERE archived = 0 AND kind IN ('plain','task')
       AND NOT EXISTS (SELECT 1 FROM event_note WHERE item_id = item.id)
       AND (@q = '' OR instr(lower(title), lower(@q)) OR instr(lower(body_md), lower(@q)))
     ORDER BY origin_day DESC, tray_order DESC, id LIMIT 50`,
  ).all({ q: query.trim() }) as ItemRow[]
  return rows.map(mapItemRow)
}

export interface InsertBookParams {
  readonly id: string
  readonly title: string
  readonly bodyMd: string
  readonly originDay: Day
  readonly dueDay: Day | null
  readonly priority: number
  readonly trayOrder: number
}

/** 插入一个便签本（kind=book；status/archived/version 走迁移默认值）。 */
export function insertBook(db: SqliteDatabase, params: InsertBookParams): void {
  db.prepare(
    `INSERT INTO item (id, kind, title, body_md, origin_day, due_day, priority, tray_order)
     VALUES (@id, 'book', @title, @bodyMd, @originDay, @dueDay, @priority, @trayOrder)`,
  ).run({
    id: params.id,
    title: params.title,
    bodyMd: params.bodyMd,
    originDay: params.originDay,
    dueDay: params.dueDay,
    priority: params.priority,
    trayOrder: params.trayOrder,
  })
}

export interface InsertChildParams {
  readonly id: string
  readonly title: string
  readonly parentId: string
  readonly originDay: Day
  readonly childOrder: number
}

/** 插入一个子任务（kind=child，必有 parent_id；父必须是 book 由服务层保证）。 */
export function insertChild(db: SqliteDatabase, params: InsertChildParams): void {
  db.prepare(
    `INSERT INTO item (id, kind, title, origin_day, parent_id, child_order)
     VALUES (@id, 'child', @title, @originDay, @parentId, @childOrder)`,
  ).run({
    id: params.id,
    title: params.title,
    originDay: params.originDay,
    parentId: params.parentId,
    childOrder: params.childOrder,
  })
}

/** 本内下一个子任务排序值 = MAX(child_order) + 1（空本从 0 开始）。 */
export function nextChildOrder(db: SqliteDatabase, bookId: string): number {
  const row = db
    .prepare(
      'SELECT COALESCE(MAX(child_order), -1) + 1 AS next_order FROM item WHERE parent_id = ?',
    )
    .get(bookId) as { readonly next_order: number }
  return row.next_order
}

/** 某本的子任务，按 child_order, id 升序（本内叠放与翻页依赖该顺序）。 */
export function listChildItems(db: SqliteDatabase, bookId: string): ItemDto[] {
  const rows = db
    .prepare(
      `SELECT ${ITEM_COLUMNS} FROM item
       WHERE parent_id = ?
       ORDER BY child_order ASC, id ASC`,
    )
    .all(bookId) as ItemRow[]
  return rows.map(mapItemRow)
}

/** 便签框里的本：未归档的 book，按 tray_order, id 排序。 */
export function listBookItemsInTray(db: SqliteDatabase): ItemDto[] {
  const rows = db
    .prepare(
      `SELECT ${ITEM_COLUMNS} FROM item
       WHERE kind = 'book' AND archived = 0
       ORDER BY tray_order ASC, id ASC`,
    )
    .all() as ItemRow[]
  return rows.map(mapItemRow)
}

/** 某日板上子任务对应的本名（批量一次查询，供 BoardItemDto.parentTitle 用）。 */
export interface ParentTitleRow {
  readonly itemId: string
  readonly title: string
}

export function listParentTitlesForBoardDay(
  db: SqliteDatabase,
  day: Day,
): ParentTitleRow[] {
  const rows = db
    .prepare(
      `SELECT child.id AS item_id, parent.title AS title
       FROM board_card bc
       JOIN item child ON child.id = bc.item_id
       JOIN item parent ON parent.id = child.parent_id
       WHERE bc.board_day = @day
         AND child.kind = 'child'`,
    )
    .all({ day }) as Array<{ readonly item_id: string; readonly title: string }>
  return rows.map((row) => ({ itemId: row.item_id, title: row.title }))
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

export interface InsertRepeatInstanceParams {
  readonly id: string
  readonly seriesId: string
  readonly originDay: Day
  readonly title: string
  readonly bodyMd: string
  readonly priority: number
  readonly estimateMin: number | null
}

/**
 * 物化一条重复任务实例（kind='repeat'，origin_day=该次日期）。
 * status/archived/version/tray_order 走迁移默认值（repeat 实例只出现在板上、不进框）。
 */
export function insertRepeatInstance(
  db: SqliteDatabase,
  params: InsertRepeatInstanceParams,
): void {
  db.prepare(
    `INSERT INTO item
       (id, kind, title, body_md, origin_day, priority, estimate_min, series_id)
     VALUES
       (@id, 'repeat', @title, @bodyMd, @originDay, @priority, @estimateMin, @seriesId)`,
  ).run({
    id: params.id,
    title: params.title,
    bodyMd: params.bodyMd,
    originDay: params.originDay,
    priority: params.priority,
    estimateMin: params.estimateMin,
    seriesId: params.seriesId,
  })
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

export interface UpdateItemDeadlineParams {
  readonly dueTime: string | null
  readonly priority?: number
  readonly itemId: string
  readonly dueDay: Day | null
  readonly expectedVersion: number
}

/**
 * 只改 `due_day` 并 `version+1`（任务端改/清期限）：**不碰 status/archived/其它列**，
 * 也不动 board_card / plan_block / series（排期与状态由各自命令维护）。
 * `WHERE id=? AND version=?` 乐观并发；返回受影响行数。
 */
export function updateItemDeadline(db: SqliteDatabase, params: UpdateItemDeadlineParams): number {
  return db
    .prepare(
      `UPDATE item
       SET due_day = @dueDay, due_time = @dueTime, priority = COALESCE(@priority, priority), version = version + 1
       WHERE id = @itemId AND version = @expectedVersion`,
    )
    .run({ ...params, priority: params.priority ?? null }).changes
}

export function updateItemContent(db: SqliteDatabase, input: UpdateContentInput): number {
  return db.prepare(`UPDATE item SET title = @title, body_md = @bodyMd, version = version + 1
    WHERE id = @itemId AND version = @expectedVersion AND archived = 0`).run(input).changes
}

export interface UpdateReturnedTaskInfoParams {
  readonly itemId: string
  readonly returnedFromDay: Day
  readonly trayOrder: number
}

/**
 * 跨日整理把未完成独立任务放回框：
 * - `returned_from_day` 记录来源日；已有更近的来源日时保留较近的那次（日期字符串比较）；
 * - `tray_order` 排到框末；
 * - 不升 `version`（这是系统整理，不是用户编辑内容；版本仍用于内容/状态的乐观并发）。
 */
export function updateReturnedTaskInfo(
  db: SqliteDatabase,
  params: UpdateReturnedTaskInfoParams,
): number {
  return db
    .prepare(
      `UPDATE item
       SET returned_from_day = CASE
             WHEN returned_from_day IS NULL OR returned_from_day < @returnedFromDay
             THEN @returnedFromDay
             ELSE returned_from_day
           END,
           tray_order = @trayOrder
       WHERE id = @itemId AND kind = 'task'`,
    )
    .run({
      itemId: params.itemId,
      returnedFromDay: params.returnedFromDay,
      trayOrder: params.trayOrder,
    }).changes
}

/**
 * 归档读模型 · 事项：`archived=1` 的独立事项（task/plain）。
 * 排序按契约注释：`version DESC, id DESC`（库中暂无 archived_at，用版本近似“近期更新在前”）。
 */
export function listArchivedItems(db: SqliteDatabase): ItemDto[] {
  const rows = db
    .prepare(
      `SELECT ${ITEM_COLUMNS} FROM item
       WHERE archived = 1 AND kind IN ('task', 'plain')
       ORDER BY version DESC, id DESC`,
    )
    .all() as ItemRow[]
  return rows.map(mapItemRow)
}

/**
 * 归档读模型 · 便签本：`archived=1` 的 book（排序同 items：version DESC, id DESC）。
 * 只返回本行 ItemDto，计数/汇总由 bookService 的批量聚合补齐（无 N+1）。
 */
export function listArchivedBooks(db: SqliteDatabase): ItemDto[] {
  const rows = db
    .prepare(
      `SELECT ${ITEM_COLUMNS} FROM item
       WHERE archived = 1 AND kind = 'book'
       ORDER BY version DESC, id DESC`,
    )
    .all() as ItemRow[]
  return rows.map(mapItemRow)
}

/**
 * 删除事项行本身（永久删除级联的最后一步）。调用方必须先清掉所有引用它的行
 * （task_change / work_log / board_card / 子任务），否则外键会拦住。
 */
export function deleteItemRow(db: SqliteDatabase, itemId: string): number {
  return db.prepare('DELETE FROM item WHERE id = ?').run(itemId).changes
}

/** 日历截止投影的一行（item.due_day 的只读投影，不占时间轴）。 */
export interface DeadlineItemRow {
  readonly id: string
  readonly kind: 'task' | 'child' | 'book' | 'repeat'
  readonly title: string
  readonly dueDay: Day
  readonly dueTime?: string
  readonly status: TaskStatus
}

/**
 * 区间内截止投影：`kind IN ('task','book','repeat')` 且 `due_day` 在
 * `[startDay, endDayExclusive)`。
 *
 * **必须包含归档事项（不加 `archived = 0`）**：独立任务「完成即自动归档」（R08），
 * 若排除归档，就会把已完成的截止旗标整条隐藏，R22/视觉 07 要求的「保留原日期 +
 * 勾号/标题划线」也无从显示（P1w 修正 P1i 的错误规则）。
 * 一次批量查询；`statusOnDay` 由服务层用 task_change 批量折叠补齐（含 done/cancelled）。
 */
export function listDeadlineItemsInRange(
  db: SqliteDatabase,
  startDay: Day,
  endDayExclusive: Day,
): DeadlineItemRow[] {
  const rows = db
    .prepare(
      `SELECT id, kind, title, due_day, due_time, status FROM item
       WHERE kind IN ('task', 'child', 'book', 'repeat')
         AND due_day IS NOT NULL
         AND due_day >= @startDay
         AND due_day < @endDayExclusive
       ORDER BY due_day ASC, id ASC`,
    )
    .all({ startDay, endDayExclusive }) as Array<{
    readonly id: string
    readonly kind: 'task' | 'child' | 'book' | 'repeat'
    readonly title: string
    readonly due_day: Day
    readonly due_time: string | null
    readonly status: TaskStatus
  }>
  return rows.map((row) => ({
    id: row.id,
    kind: row.kind,
    title: row.title,
    dueDay: row.due_day,
    ...(row.due_time ? { dueTime: row.due_time } : {}),
    status: row.status,
  }))
}

/**
 * 可排期候选（`calendar.candidates`）：**全库** `archived=0 AND kind IN ('task','child','repeat')`，
 * **不受「今天板上」限制**（跨日期/跨板面的任务都要能选来排期）。
 * 子任务 `parentTitle` 用 LEFT JOIN 一次带出所属本标题（无 N+1）。
 * 排序：kind（task → child → repeat）、title、id。
 */
export function listSchedulableCandidates(db: SqliteDatabase): SchedulableItemDto[] {
  const rows = db
    .prepare(
      `SELECT i.id AS id,
              i.kind AS kind,
              i.title AS title,
              i.status AS status,
              CASE WHEN i.kind = 'child' THEN p.title ELSE NULL END AS parent_title
       FROM item i
       LEFT JOIN item p ON p.id = i.parent_id
       WHERE i.archived = 0
         AND i.kind IN ('task', 'child', 'repeat')
       ORDER BY CASE i.kind WHEN 'task' THEN 0 WHEN 'child' THEN 1 ELSE 2 END,
                i.title ASC,
                i.id ASC`,
    )
    .all() as Array<{
    readonly id: string
    readonly kind: 'task' | 'child' | 'repeat'
    readonly title: string
    readonly status: TaskStatus
    readonly parent_title: string | null
  }>
  return rows.map((row) => ({
    id: row.id,
    kind: row.kind,
    title: row.title,
    parentTitle: row.parent_title,
    status: row.status,
    archived: false,
  }))
}
