import type { Database as SqliteDatabase } from 'better-sqlite3'

import type { PlanBlockDto } from '../../../shared/api'

/**
 * plan_block 表仓储：弹性时间块读写与重叠候选查询。
 * 只做 SQL 与 snake_case ↔ camelCase 映射；业务校验/冲突 DTO 在 schedulingService。
 */

interface PlanBlockRow {
  readonly id: string
  readonly item_id: string
  readonly start_local: string
  readonly end_local: string
  readonly version: number
}

const COLUMNS = 'id, item_id, start_local, end_local, version'

function mapPlanBlockRow(row: PlanBlockRow): PlanBlockDto {
  return {
    id: row.id,
    itemId: row.item_id,
    startLocal: row.start_local,
    endLocal: row.end_local,
    version: row.version,
  }
}

export interface InsertPlanBlockParams {
  readonly id: string
  readonly itemId: string
  readonly startLocal: string
  readonly endLocal: string
  readonly version: number
}

/** 新建弹性块。 */
export function insertPlanBlock(
  db: SqliteDatabase,
  params: InsertPlanBlockParams,
): PlanBlockDto {
  db.prepare(
    `INSERT INTO plan_block (id, item_id, start_local, end_local, version)
     VALUES (@id, @itemId, @startLocal, @endLocal, @version)`,
  ).run(params)
  return {
    id: params.id,
    itemId: params.itemId,
    startLocal: params.startLocal,
    endLocal: params.endLocal,
    version: params.version,
  }
}

/** 按 id 取块；不存在返回 null。 */
export function findPlanBlockById(db: SqliteDatabase, blockId: string): PlanBlockDto | null {
  const row = db
    .prepare(`SELECT ${COLUMNS} FROM plan_block WHERE id = ?`)
    .get(blockId) as PlanBlockRow | undefined
  return row === undefined ? null : mapPlanBlockRow(row)
}

export interface UpdatePlanBlockParams {
  readonly id: string
  readonly startLocal: string
  readonly endLocal: string
  readonly expectedVersion: number
}

/** 改块时间：`WHERE id=? AND version=?` 乐观并发，version+1；返回受影响行数。 */
export function updatePlanBlock(db: SqliteDatabase, params: UpdatePlanBlockParams): number {
  return db
    .prepare(
      `UPDATE plan_block
       SET start_local = @startLocal,
           end_local = @endLocal,
           version = version + 1
       WHERE id = @id AND version = @expectedVersion`,
    )
    .run(params).changes
}

/** 删除块（带版本校验）；返回受影响行数。 */
export function deletePlanBlock(
  db: SqliteDatabase,
  blockId: string,
  expectedVersion: number,
): number {
  return db
    .prepare('DELETE FROM plan_block WHERE id = ? AND version = ?')
    .run(blockId, expectedVersion).changes
}

/**
 * 删除某事项的**全部**时间块（事项永久删除级联用，否则 plan_block.item_id 外键会拦住）。
 * 返回受影响行数。
 */
export function deletePlanBlocksForItem(db: SqliteDatabase, itemId: string): number {
  return db.prepare('DELETE FROM plan_block WHERE item_id = ?').run(itemId).changes
}

/**
 * 区间内弹性块：按**实际时间交集**查询
 * `start_local < rangeEnd AND end_local > rangeStart`（跨日块只要与区间相交就返回）。
 * 排序：start_local, id（契约约定）。
 */
export function listPlanBlocksInTimeRange(
  db: SqliteDatabase,
  rangeStartLocal: string,
  rangeEndLocal: string,
): PlanBlockDto[] {
  const rows = db
    .prepare(
      `SELECT ${COLUMNS} FROM plan_block
       WHERE start_local < @rangeEndLocal
         AND end_local > @rangeStartLocal
       ORDER BY start_local ASC, id ASC`,
    )
    .all({ rangeStartLocal, rangeEndLocal }) as PlanBlockRow[]
  return rows.map(mapPlanBlockRow)
}

/**
 * 某事项的全部弹性块，按 `start_local, id` 升序（`item.detail.plannedBlocks` 用）。
 */
export function listPlanBlocksByItem(db: SqliteDatabase, itemId: string): PlanBlockDto[] {
  const rows = db
    .prepare(
      `SELECT ${COLUMNS} FROM plan_block WHERE item_id = ? ORDER BY start_local ASC, id ASC`,
    )
    .all(itemId) as PlanBlockRow[]
  return rows.map(mapPlanBlockRow)
}

/**
 * 本地 `YYYY-MM-DDTHH:mm` → 「自 epoch 起的分钟数」。
 * 只用 UTC 做**日历日**推进（杜绝本地时区/DST 干扰），时分原样加；用于跨午夜算实际时长。
 */
function localDateTimeToMinutes(localDateTime: string): number {
  const datePart = localDateTime.slice(0, 10)
  const timePart = localDateTime.slice(11, 16)
  const year = Number(datePart.slice(0, 4))
  const month = Number(datePart.slice(5, 7))
  const day = Number(datePart.slice(8, 10))
  const hour = Number(timePart.slice(0, 2))
  const minute = Number(timePart.slice(3, 5))
  return Math.floor(Date.UTC(year, month - 1, day) / 60_000) + hour * 60 + minute
}

/** 单个弹性块的实际时长（分钟；跨午夜按结束-开始，正长度由保存校验保证）。 */
export function planBlockMinutes(block: Pick<PlanBlockDto, 'startLocal' | 'endLocal'>): number {
  return localDateTimeToMinutes(block.endLocal) - localDateTimeToMinutes(block.startLocal)
}

/**
 * 某事项「已安排时长」合计（Σ 各块 end-start 分钟，跨午夜按实际时长）。
 * 与 `work_log` 的实际投入 `actualMin` **是两条独立口径**：块增删只影响本值。
 */
export function plannedMinForItem(db: SqliteDatabase, itemId: string): number {
  return listPlanBlocksByItem(db, itemId).reduce((sum, block) => sum + planBlockMinutes(block), 0)
}

/** 与给定区间**交集为正长度的候选固定日程**（不含全天日程：它不占时间轴）。 */
export interface OverlapEventRow {
  readonly id: string
  readonly title: string
  readonly startLocal: string
  readonly endLocal: string
}

export function listOverlappingEvents(
  db: SqliteDatabase,
  startLocal: string,
  endLocal: string,
): OverlapEventRow[] {
  const rows = db
    .prepare(
      `SELECT id, title, start_local, end_local FROM fixed_event
       WHERE is_point = 0 AND cancelled = 0
         AND all_day = 0
         AND start_local < @endLocal
         AND end_local > @startLocal
       ORDER BY start_local ASC, id ASC`,
    )
    .all({ startLocal, endLocal }) as Array<{
    readonly id: string
    readonly title: string
    readonly start_local: string
    readonly end_local: string
  }>
  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    startLocal: row.start_local,
    endLocal: row.end_local,
  }))
}

/** 与给定区间相交的**其它弹性块**候选（含同一任务的其它段；排除自身块）。 */
export interface OverlapBlockRow {
  readonly id: string
  readonly itemId: string
  readonly title: string
  readonly startLocal: string
  readonly endLocal: string
}

export function listOverlappingBlocks(
  db: SqliteDatabase,
  startLocal: string,
  endLocal: string,
  excludeBlockId: string | null,
): OverlapBlockRow[] {
  const rows = db
    .prepare(
      `SELECT b.id AS id,
              b.item_id AS item_id,
              i.title AS title,
              b.start_local AS start_local,
              b.end_local AS end_local
       FROM plan_block b
       JOIN item i ON i.id = b.item_id
       WHERE b.start_local < @endLocal
         AND b.end_local > @startLocal
         AND (@excludeBlockId IS NULL OR b.id <> @excludeBlockId)
       ORDER BY b.start_local ASC, b.id ASC`,
    )
    .all({ startLocal, endLocal, excludeBlockId }) as Array<{
    readonly id: string
    readonly item_id: string
    readonly title: string
    readonly start_local: string
    readonly end_local: string
  }>
  return rows.map((row) => ({
    id: row.id,
    itemId: row.item_id,
    title: row.title,
    startLocal: row.start_local,
    endLocal: row.end_local,
  }))
}
