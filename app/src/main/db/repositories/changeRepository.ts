import type { Database as SqliteDatabase } from 'better-sqlite3'

import type { Day, TaskChangeDto, TaskStatus } from '../../../shared/api'

/**
 * task_change 表仓储：状态事件读写与按日折叠查询。
 *
 * `seq` 是全局单调序列（跨事项唯一），由服务层在写事务内取 `MAX(seq)+1` 写入；
 * 同一事项的变更按 `(effective_day, seq)` 排序，历史板按此折叠出当日生效状态。
 */

interface TaskChangeRow {
  readonly id: string
  readonly item_id: string
  readonly effective_day: Day
  readonly recorded_at: string
  readonly seq: number
  readonly from_state: TaskStatus
  readonly to_state: TaskStatus
  readonly reason: string | null
  readonly reverses_id: string | null
}

const CHANGE_COLUMNS = `
  id, item_id, effective_day, recorded_at, seq, from_state, to_state, reason, reverses_id
`

function mapChangeRow(row: TaskChangeRow): TaskChangeDto {
  return {
    id: row.id,
    itemId: row.item_id,
    effectiveDay: row.effective_day,
    recordedAt: row.recorded_at,
    seq: row.seq,
    fromState: row.from_state,
    toState: row.to_state,
    reason: row.reason,
    reversesId: row.reverses_id,
  }
}

/** 下一全局事件序号 = MAX(seq) + 1（空表从 1 开始；必须在写事务内调用）。 */
export function nextChangeSeq(db: SqliteDatabase): number {
  const row = db
    .prepare('SELECT COALESCE(MAX(seq), 0) + 1 AS next_seq FROM task_change')
    .get() as { readonly next_seq: number }
  return row.next_seq
}

export interface InsertTaskChangeParams {
  readonly id: string
  readonly itemId: string
  readonly effectiveDay: Day
  readonly recordedAt: string
  readonly seq: number
  readonly fromState: TaskStatus
  readonly toState: TaskStatus
  readonly reason: string | null
  readonly reversesId: string | null
}

/** 写入一条状态事件并返回落库 DTO。 */
export function insertTaskChange(
  db: SqliteDatabase,
  params: InsertTaskChangeParams,
): TaskChangeDto {
  db.prepare(
    `INSERT INTO task_change
       (id, item_id, effective_day, recorded_at, seq, from_state, to_state, reason, reverses_id)
     VALUES
       (@id, @itemId, @effectiveDay, @recordedAt, @seq, @fromState, @toState, @reason, @reversesId)`,
  ).run({
    id: params.id,
    itemId: params.itemId,
    effectiveDay: params.effectiveDay,
    recordedAt: params.recordedAt,
    seq: params.seq,
    fromState: params.fromState,
    toState: params.toState,
    reason: params.reason,
    reversesId: params.reversesId,
  })
  return {
    id: params.id,
    itemId: params.itemId,
    effectiveDay: params.effectiveDay,
    recordedAt: params.recordedAt,
    seq: params.seq,
    fromState: params.fromState,
    toState: params.toState,
    reason: params.reason,
    reversesId: params.reversesId,
  }
}

/** 某事项最近一条登记的事件（按 seq 倒序）；撤销时指向它。 */
export function findLastChangeByItem(db: SqliteDatabase, itemId: string): TaskChangeDto | null {
  const row = db
    .prepare(
      `SELECT ${CHANGE_COLUMNS} FROM task_change
       WHERE item_id = ?
       ORDER BY seq DESC
       LIMIT 1`,
    )
    .get(itemId) as TaskChangeRow | undefined
  return row === undefined ? null : mapChangeRow(row)
}

/** 某事项全部事件，按 (effective_day, seq) 升序（详情面板用）。 */
export function listChangesByItem(db: SqliteDatabase, itemId: string): TaskChangeDto[] {
  const rows = db
    .prepare(
      `SELECT ${CHANGE_COLUMNS} FROM task_change
       WHERE item_id = ?
       ORDER BY effective_day ASC, seq ASC`,
    )
    .all(itemId) as TaskChangeRow[]
  return rows.map(mapChangeRow)
}

/**
 * 批量取多个事项的全部状态事件（日历截止投影算 statusOnDay 用，一次查询、无 N+1）。
 * 排序：item_id → effective_day → seq，方便调用方按事项分组后顺序折叠。
 */
export function listChangesForItems(
  db: SqliteDatabase,
  itemIds: readonly string[],
): TaskChangeDto[] {
  if (itemIds.length === 0) return []
  const placeholders = itemIds.map(() => '?').join(', ')
  const rows = db
    .prepare(
      `SELECT ${CHANGE_COLUMNS} FROM task_change
       WHERE item_id IN (${placeholders})
       ORDER BY item_id ASC, effective_day ASC, seq ASC`,
    )
    .all(...itemIds) as TaskChangeRow[]
  return rows.map(mapChangeRow)
}

/**
 * 删除某事项的全部状态事件（永久删除级联用）。
 * `reverses_id` 是自引用外键：先把本事项事件的 `reverses_id` 置 NULL 再删，
 * 否则外键会拦住删除。
 */
export function deleteChangesForItem(db: SqliteDatabase, itemId: string): number {
  db.prepare('UPDATE task_change SET reverses_id = NULL WHERE item_id = ?').run(itemId)
  return db.prepare('DELETE FROM task_change WHERE item_id = ?').run(itemId).changes
}
