import type { Database as SqliteDatabase } from 'better-sqlite3'

import type { Day } from '../../../shared/api'

/**
 * 装饰版本仓储（D2）：
 * - `decor_version` 按 `effective_day` 唯一（一天一版）；
 * - `decor_entry` 属于某版本（删除版本级联删条目），引用 asset 但不删除 asset；
 * - 读某日：取 `effective_day <= day` 的**最大**版本；无版本返回 null。
 */

export interface DecorVersionRow {
  readonly id: string
  readonly effectiveDay: Day
}

export interface DecorEntryRow {
  readonly decorId: string
  readonly assetId: string
  readonly storageKey: string
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
  readonly zOrder: number
}

/** 该日生效版本：`effective_day <= day` 中最大的一版（无则 null）。 */
export function findEffectiveDecorVersion(
  db: SqliteDatabase,
  day: Day,
): DecorVersionRow | null {
  const row = db
    .prepare(
      `SELECT id, effective_day FROM decor_version
       WHERE effective_day <= ?
       ORDER BY effective_day DESC
       LIMIT 1`,
    )
    .get(day) as { readonly id: string; readonly effective_day: Day } | undefined
  return row === undefined ? null : { id: row.id, effectiveDay: row.effective_day }
}

/** 某日**精确**版本（saveToday 覆盖用）；无则 null。 */
export function findDecorVersionByDay(
  db: SqliteDatabase,
  day: Day,
): DecorVersionRow | null {
  const row = db
    .prepare('SELECT id, effective_day FROM decor_version WHERE effective_day = ?')
    .get(day) as { readonly id: string; readonly effective_day: Day } | undefined
  return row === undefined ? null : { id: row.id, effectiveDay: row.effective_day }
}

export function insertDecorVersion(
  db: SqliteDatabase,
  params: { readonly id: string; readonly effectiveDay: Day; readonly createdAt: string },
): void {
  db.prepare(
    'INSERT INTO decor_version (id, effective_day, created_at) VALUES (?, ?, ?)',
  ).run(params.id, params.effectiveDay, params.createdAt)
}

/** 清空某版本的全部条目（saveToday 覆盖今天时用）；返回删除条数。 */
export function deleteDecorEntriesForVersion(db: SqliteDatabase, versionId: string): number {
  return db.prepare('DELETE FROM decor_entry WHERE version_id = ?').run(versionId).changes
}

export interface InsertDecorEntryParams {
  readonly versionId: string
  readonly decorId: string
  readonly assetId: string
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
  readonly zOrder: number
}

export function insertDecorEntry(db: SqliteDatabase, params: InsertDecorEntryParams): void {
  db.prepare(
    `INSERT INTO decor_entry (version_id, decor_id, asset_id, x, y, w, h, z_order)
     VALUES (@versionId, @decorId, @assetId, @x, @y, @w, @h, @zOrder)`,
  ).run(params)
}

/** 某版本的条目（JOIN asset 取 storage_key 供 asset:// url），按 z_order 升序。 */
export function listDecorEntries(db: SqliteDatabase, versionId: string): DecorEntryRow[] {
  const rows = db
    .prepare(
      `SELECT de.decor_id AS decor_id,
              de.asset_id AS asset_id,
              a.storage_key AS storage_key,
              de.x AS x, de.y AS y, de.w AS w, de.h AS h, de.z_order AS z_order
       FROM decor_entry de
       JOIN asset a ON a.id = de.asset_id
       WHERE de.version_id = ?
       ORDER BY de.z_order ASC, de.decor_id ASC`,
    )
    .all(versionId) as Array<{
    readonly decor_id: string
    readonly asset_id: string
    readonly storage_key: string
    readonly x: number
    readonly y: number
    readonly w: number
    readonly h: number
    readonly z_order: number
  }>
  return rows.map((row) => ({
    decorId: row.decor_id,
    assetId: row.asset_id,
    storageKey: row.storage_key,
    x: row.x,
    y: row.y,
    w: row.w,
    h: row.h,
    zOrder: row.z_order,
  }))
}
