import { randomUUID } from 'node:crypto'

import type { Database as SqliteDatabase } from 'better-sqlite3'

import type { Day } from '../../shared/api'
import {
  countCardsOnBoard,
  ensureBoardRow,
  insertCard,
  nextZOrder,
} from '../db/repositories/boardRepository'
import { insertRepeatInstance } from '../db/repositories/itemRepository'
import {
  findRepeatInstanceId,
  listMaterializedSeriesIdsForDay,
  listSeriesActiveOnDay,
  listSkippedSeriesIdsForDay,
  type SeriesRecord,
} from '../db/repositories/seriesRepository'
import { clampCardRect } from './cardGeometry'
import { isSeriesDueOnDay } from './repeatRule'

/**
 * 重复任务物化器：访问某日白板时，按规则生成当天的重复任务实例并放进当天板。
 *
 * 幂等：
 * - `(series_id, origin_day)` 有 UNIQUE 约束，生成前批量查已存在集合，已存在就跳过；
 * - 被 `series_skip` 屏蔽的那一天不生成；
 * - 物化与 `board.get` 在同一事务内完成，重复访问不会重复生成/重复回收。
 *
 * 默认放置位置（任务书定死，p2 侧不再算位置）：按该日已有卡片数量 n 做瀑布排布：
 *   x = 0.06 + (n % 4) * 0.22，y = 0.10 + floor(n / 4) * 0.24，w = 0.18，h = 0.20，
 * 越界由 clampCardRect 夹紧（例如卡片很多时 y 被压到板内）。
 */

/** 重复任务卡片默认宽高（相对板面）。 */
export const REPEAT_CARD_W = 0.18
export const REPEAT_CARD_H = 0.20

/** 第 n 张重复卡片的默认矩形（n 从 0 开始，为当日已有卡片数量 + 本次序号）。 */
export function repeatCardRect(n: number): {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
} {
  const x = 0.06 + (n % 4) * 0.22
  const y = 0.1 + Math.floor(n / 4) * 0.24
  return clampCardRect({ x, y, w: REPEAT_CARD_W, h: REPEAT_CARD_H })
}

/** 在指定日插入一条实例 + 当天卡片；调用方负责判定到期/未生成/未屏蔽与事务。 */
function insertInstanceAndCard(
  db: SqliteDatabase,
  series: SeriesRecord,
  day: Day,
  nowIso: string,
  cardIndex: number,
  zOrder: number,
): string {
  const instanceId = randomUUID()
  insertRepeatInstance(db, {
    id: instanceId,
    seriesId: series.id,
    originDay: day,
    title: series.template.title,
    bodyMd: series.template.bodyMd,
    priority: series.template.priority,
    estimateMin: series.template.estimateMin,
  })
  ensureBoardRow(db, day, nowIso)
  const rect = repeatCardRect(cardIndex)
  insertCard(db, {
    id: randomUUID(),
    day,
    itemId: instanceId,
    x: rect.x,
    y: rect.y,
    w: rect.w,
    h: rect.h,
    zOrder,
  })
  return instanceId
}

/**
 * 为某日物化全部到期的重复任务（`board.get` 事务内调用）。
 * 固定查询条数：候选规则 1 条；有到期候选时再加 屏蔽键/已生成/卡数/下一个层序 各 1 条，
 * 不随卡片数增长（生成实例本身是写操作）。
 *
 * @returns 本次新生成的实例数（0 表示无到期/全部已存在或被跳过）
 */
export function materializeRepeatTasksForDay(
  db: SqliteDatabase,
  day: Day,
  nowIso: string,
): number {
  const dueSeries = listSeriesActiveOnDay(db, day).filter((series) =>
    isSeriesDueOnDay(series.rule, day),
  )
  if (dueSeries.length === 0) return 0

  const skipped = listSkippedSeriesIdsForDay(db, day)
  const materialized = listMaterializedSeriesIdsForDay(db, day)
  const pending = dueSeries.filter(
    (series) => !skipped.has(series.id) && !materialized.has(series.id),
  )
  if (pending.length === 0) return 0

  const cardCount = countCardsOnBoard(db, day)
  const zOrderBase = nextZOrder(db, day)
  pending.forEach((series, index) => {
    insertInstanceAndCard(db, series, day, nowIso, cardCount + index, zOrderBase + index)
  })
  return pending.length
}

/**
 * 创建规则时立刻物化起始日当天（若当天到期且未被跳过、尚未生成）。
 * 与批量物化复用同一插入逻辑，保证字段与默认位置规则只有一份实现。
 *
 * @returns 实例 id；未生成（不到期 / 已生成 / 已跳过）返回 null
 */
export function materializeSeriesOnDay(
  db: SqliteDatabase,
  series: SeriesRecord,
  day: Day,
  nowIso: string,
): string | null {
  if (!isSeriesDueOnDay(series.rule, day)) return null
  const skipped = listSkippedSeriesIdsForDay(db, day)
  if (skipped.has(series.id)) return null
  const existing = findRepeatInstanceId(db, series.id, day)
  if (existing !== null) return existing

  const cardCount = countCardsOnBoard(db, day)
  const zOrder = nextZOrder(db, day)
  return insertInstanceAndCard(db, series, day, nowIso, cardCount, zOrder)
}
