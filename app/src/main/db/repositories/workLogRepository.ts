import type { Database as SqliteDatabase } from 'better-sqlite3'

import type { Day, WorkLogDto, WorkTotalsDto } from '../../../shared/api'
import { plannedMinForItem } from './planBlockRepository'

/**
 * work_log 表仓储：执行记录读写与按任务聚合的实际投入。
 *
 * `minutes`：NULL = 未填，0 = 明确填了零分钟；读模型必须保留这两态。
 * 汇总只查 work_log 单表（先按 item_id 聚合），不与其它表 join 求和，
 * 避免将来联便签本/子任务时把记录重复计入。
 */

interface WorkLogRow {
  readonly id: string
  readonly item_id: string
  readonly work_day: Day
  readonly minutes: number | null
  readonly activity: string
  readonly outcome: string
  readonly difficulty: string
  readonly next_step: string
  readonly created_at: string
}

const WORK_LOG_COLUMNS = `
  id, item_id, work_day, minutes, activity, outcome, difficulty, next_step, created_at
`

function mapWorkLogRow(row: WorkLogRow): WorkLogDto {
  return {
    id: row.id,
    itemId: row.item_id,
    workDay: row.work_day,
    minutes: row.minutes,
    activity: row.activity,
    outcome: row.outcome,
    difficulty: row.difficulty,
    nextStep: row.next_step,
    createdAt: row.created_at,
  }
}

export interface InsertWorkLogParams {
  readonly id: string
  readonly itemId: string
  readonly workDay: Day
  readonly minutes: number | null
  readonly activity: string
  readonly outcome: string
  readonly difficulty: string
  readonly nextStep: string
  readonly createdAt: string
}

/** 写入一条执行记录并返回完整 DTO。 */
export function insertWorkLog(db: SqliteDatabase, params: InsertWorkLogParams): WorkLogDto {
  db.prepare(
    `INSERT INTO work_log
       (id, item_id, work_day, minutes, activity, outcome, difficulty, next_step, created_at)
     VALUES
       (@id, @itemId, @workDay, @minutes, @activity, @outcome, @difficulty, @nextStep, @createdAt)`,
  ).run({
    id: params.id,
    itemId: params.itemId,
    workDay: params.workDay,
    minutes: params.minutes,
    activity: params.activity,
    outcome: params.outcome,
    difficulty: params.difficulty,
    nextStep: params.nextStep,
    createdAt: params.createdAt,
  })
  return {
    id: params.id,
    itemId: params.itemId,
    workDay: params.workDay,
    minutes: params.minutes,
    activity: params.activity,
    outcome: params.outcome,
    difficulty: params.difficulty,
    nextStep: params.nextStep,
    createdAt: params.createdAt,
  }
}

/** 某事项全部执行记录，按 (work_day, created_at, id) 升序（详情面板用）。 */
export function listWorkLogsByItem(db: SqliteDatabase, itemId: string): WorkLogDto[] {
  const rows = db
    .prepare(
      `SELECT ${WORK_LOG_COLUMNS} FROM work_log
       WHERE item_id = ?
       ORDER BY work_day ASC, created_at ASC, id ASC`,
    )
    .all(itemId) as WorkLogRow[]
  return rows.map(mapWorkLogRow)
}

/**
 * 某事项的实际投入汇总：`SUM(minutes)` + `COUNT(*)`。
 * SUM 忽略 NULL（未填不贡献分钟），全为 NULL 时返回 0。
 */
export function getWorkTotals(db: SqliteDatabase, itemId: string): WorkTotalsDto {
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(minutes), 0) AS actual_min, COUNT(*) AS work_log_count
       FROM work_log
       WHERE item_id = ?`,
    )
    .get(itemId) as { readonly actual_min: number; readonly work_log_count: number }
  return {
    actualMin: row.actual_min,
    workLogCount: row.work_log_count,
    // 已安排时长：Σ plan_block 实际时长（跨午夜按实际时长），与 work_log 的实际投入独立。
    plannedMin: plannedMinForItem(db, itemId),
  }
}

/** 删除某事项的全部执行记录（永久删除级联用）；返回删除条数。 */
export function deleteWorkLogsForItem(db: SqliteDatabase, itemId: string): number {
  return db.prepare('DELETE FROM work_log WHERE item_id = ?').run(itemId).changes
}
