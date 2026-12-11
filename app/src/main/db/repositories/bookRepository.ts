import type { Database as SqliteDatabase } from 'better-sqlite3'

/**
 * 便签本读模型聚合：子任务计数与预计/投入汇总。
 *
 * 口径（P1e 任务书第 3 条，跨日整理与活动框以后复用，不要另起一套）：
 * - childCount = 全部子任务（含已取消）；
 * - doneCount = status='done'；
 * - cancelledCount = status='cancelled'（不计入 remainingCount）；
 * - remainingCount = status IN ('pending','in_progress')；
 * - estimateMinTotal = 子任务 estimate_min 非空之和；全部为空 → null（不是 0）；
 * - actualMinTotal = 各子任务 work_log.minutes 先按 item_id 聚合再求和。
 *
 * 关键：actualMinTotal 必须两层聚合（先按子任务、再按本），
 * 不能 `work_log JOIN item GROUP BY parent_id` 一步 SUM，否则一条子任务
 * 有多条投入时会被乘出来。
 */

/** 单个本的子任务计数与预计汇总。 */
export interface ChildAggregateRow {
  readonly bookId: string
  readonly childCount: number
  readonly doneCount: number
  readonly cancelledCount: number
  readonly remainingCount: number
  readonly estimateMinSum: number | null
  readonly estimateMinCount: number
}

const CHILD_AGGREGATE_SQL = `
  SELECT parent_id AS book_id,
         COUNT(*) AS child_count,
         COALESCE(SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END), 0) AS done_count,
         COALESCE(SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END), 0) AS cancelled_count,
         COALESCE(
           SUM(CASE WHEN status IN ('pending', 'in_progress') THEN 1 ELSE 0 END),
           0
         ) AS remaining_count,
         SUM(estimate_min) AS estimate_min_sum,
         COUNT(estimate_min) AS estimate_min_count
  FROM item
  WHERE kind = 'child' AND parent_id IS NOT NULL
`

interface RawChildAggregateRow {
  readonly book_id: string
  readonly child_count: number
  readonly done_count: number
  readonly cancelled_count: number
  readonly remaining_count: number
  readonly estimate_min_sum: number | null
  readonly estimate_min_count: number
}

function mapChildAggregate(row: RawChildAggregateRow): ChildAggregateRow {
  return {
    bookId: row.book_id,
    childCount: row.child_count,
    doneCount: row.done_count,
    cancelledCount: row.cancelled_count,
    remainingCount: row.remaining_count,
    estimateMinSum: row.estimate_min_sum,
    estimateMinCount: row.estimate_min_count,
  }
}

/** 所有本的子任务计数/预计汇总（便签框批量用，一次查询）。 */
export function listChildAggregates(db: SqliteDatabase): ChildAggregateRow[] {
  const rows = db
    .prepare(`${CHILD_AGGREGATE_SQL} GROUP BY parent_id`)
    .all() as RawChildAggregateRow[]
  return rows.map(mapChildAggregate)
}

/** 单个本的子任务计数/预计汇总；没有任何子任务时返回 null。 */
export function findChildAggregate(
  db: SqliteDatabase,
  bookId: string,
): ChildAggregateRow | null {
  const row = db
    .prepare(`${CHILD_AGGREGATE_SQL} AND parent_id = @bookId GROUP BY parent_id`)
    .get({ bookId }) as RawChildAggregateRow | undefined
  return row === undefined ? null : mapChildAggregate(row)
}

/**
 * 各本的实际投入分钟合计：先按子任务聚合 work_log，再按本求和。
 * 只统计 kind='child' 的 work_log（本本身不记投入）。
 */
export function listActualMinTotals(db: SqliteDatabase): Map<string, number> {
  const rows = db
    .prepare(
      `SELECT per_item.parent_id AS book_id, SUM(per_item.item_minutes) AS actual_min
       FROM (
         SELECT i.parent_id AS parent_id,
                w.item_id AS item_id,
                SUM(w.minutes) AS item_minutes
         FROM work_log w
         JOIN item i ON i.id = w.item_id
         WHERE i.kind = 'child' AND i.parent_id IS NOT NULL
         GROUP BY i.parent_id, w.item_id
       ) AS per_item
       GROUP BY per_item.parent_id`,
    )
    .all() as Array<{ readonly book_id: string; readonly actual_min: number | null }>
  return new Map(rows.map((row) => [row.book_id, row.actual_min ?? 0]))
}

/** 单个本的实际投入分钟合计（同上口径，单本用）。 */
export function findActualMinTotal(db: SqliteDatabase, bookId: string): number {
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(per_item.item_minutes), 0) AS actual_min
       FROM (
         SELECT w.item_id AS item_id, SUM(w.minutes) AS item_minutes
         FROM work_log w
         JOIN item i ON i.id = w.item_id
         WHERE i.kind = 'child' AND i.parent_id = @bookId
         GROUP BY w.item_id
       ) AS per_item`,
    )
    .get({ bookId }) as { readonly actual_min: number }
  return row.actual_min
}
