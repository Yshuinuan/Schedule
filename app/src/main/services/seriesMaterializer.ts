import { randomUUID } from 'node:crypto'

import type { Database as SqliteDatabase } from 'better-sqlite3'

import type { Day } from '../../shared/api'
import { addDays } from '../../shared/date'
import {
  countCardsOnBoard,
  ensureBoardRow,
  insertCard,
  nextZOrder,
} from '../db/repositories/boardRepository'
import {
  findSeriesEventId,
  insertFixedEventIfAbsent,
  listSeriesEventKeysInRange,
} from '../db/repositories/eventRepository'
import { insertRepeatInstance } from '../db/repositories/itemRepository'
import {
  findRepeatInstanceId,
  listEventSeriesInRange,
  listMaterializedSeriesIdsForDay,
  listSeriesActiveOnDay,
  listSeriesSkipsInRange,
  listSkippedSeriesIdsForDay,
  seriesOriginKey,
  type EventSeriesRecord,
  type TaskSeriesRecord,
} from '../db/repositories/seriesRepository'
import { clampCardRect } from './cardGeometry'
import { isSeriesDueOnDay } from './repeatRule'

/**
 * 重复物化器（重复任务 → 白板卡片；重复日程 → 日历事件）。
 *
 * 幂等：
 * - 重复任务：`item` 的 `(series_id, origin_day)` UNIQUE；
 * - 重复日程：`fixed_event` 的 `(series_id, origin_day)` 部分唯一索引（0006）；
 * - 被 `series_skip` 屏蔽的那一天不生成；
 * - 物化与读操作在同一事务内完成，重复访问不会重复生成/重复回收。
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
  series: TaskSeriesRecord,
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
  attachCard(db, instanceId, day, nowIso, cardIndex, zOrder)
  return instanceId
}

function attachCard(db: SqliteDatabase, instanceId: string, day: Day, nowIso: string, cardIndex: number, zOrder: number) {
  ensureBoardRow(db, day, nowIso)
  const rect = repeatCardRect(cardIndex)
  insertCard(db, {
    id: randomUUID(),
    day,
    itemId: instanceId,
    docId: null,
    x: rect.x,
    y: rect.y,
    w: rect.w,
    h: rect.h,
    zOrder,
  })
}

/** 已经打开过的日期立即对齐，未访问的日期继续在首次打开时生成。 */
export function reconcileTaskCards(db: SqliteDatabase, series: TaskSeriesRecord, first: Day, now: string) {
  const instances = db.prepare(`SELECT i.id, i.origin_day AS day, c.id AS card
    FROM item i LEFT JOIN board_card c ON c.item_id=i.id AND c.board_day=i.origin_day
    WHERE i.series_id=? AND i.kind='repeat'`).all(series.id) as { id:string; day:Day; card:string | null }[]
  const known = new Set(instances.map(i => i.day))
  const remove = db.prepare('DELETE FROM board_card WHERE id = ?')
  // 只清理从未编辑且无引用的自动实例。投入、状态、排期、关联及手写内容留在原日期。
  const discard = db.prepare(`DELETE FROM item WHERE id=? AND version=1 AND status='pending'
    AND NOT EXISTS (SELECT 1 FROM work_log WHERE item_id=item.id)
    AND NOT EXISTS (SELECT 1 FROM task_change WHERE item_id=item.id)
    AND NOT EXISTS (SELECT 1 FROM plan_block WHERE item_id=item.id)
    AND NOT EXISTS (SELECT 1 FROM item_resource WHERE item_id=item.id)
    AND NOT EXISTS (SELECT 1 FROM event_note WHERE item_id=item.id)
    AND NOT EXISTS (SELECT 1 FROM board_card WHERE item_id=item.id)`)
  for (const row of instances) {
    if (!isSeriesDueOnDay(series.rule, row.day)) {
      if (row.card) remove.run(row.card)
      discard.run(row.id)
    } else if (!row.card && !listSkippedSeriesIdsForDay(db, row.day).has(series.id)) {
      attachCard(db, row.id, row.day, now, countCardsOnBoard(db, row.day), nextZOrder(db, row.day))
    }
  }
  const days = db.prepare('SELECT day FROM board WHERE day >= ? AND (? IS NULL OR day <= ?)')
    .pluck().all(series.rule.startDay, series.rule.untilDay, series.rule.untilDay) as Day[]
  for (const day of new Set([first, ...days])) {
    if (!known.has(day)) materializeSeriesOnDay(db, series, day, now)
  }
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
  const dueSeries = listSeriesActiveOnDay(db, day, 'task').filter((series) =>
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
  series: TaskSeriesRecord,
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

/* ------------------------------------------------------------------------- */
/* 重复日程（fixed_event 实例）                                                */
/* ------------------------------------------------------------------------- */

/** 某规则的模板 + 到期日拼出实例的起止时刻（非全天；跨午夜不支持，end 与 start 同日）。 */
function eventTimes(series: EventSeriesRecord, day: Day): {
  readonly startLocal: string | null
  readonly endLocal: string | null
} {
  const template = series.template
  if (template.allDay) return { startLocal: null, endLocal: null }
  return {
    startLocal: `${day}T${template.startLocalTime ?? '00:00'}`,
    endLocal: `${day}T${template.endLocalTime ?? '00:00'}`,
  }
}

/** 插入一条重复日程实例（幂等：唯一索引冲突时静默跳过）。 */
function insertEventInstance(
  db: SqliteDatabase,
  series: EventSeriesRecord,
  day: Day,
): string {
  const times = eventTimes(series, day)
  const id = randomUUID()
  insertFixedEventIfAbsent(db, {
    id,
    seriesId: series.id,
    originDay: day,
    title: series.template.title,
    description: series.template.description,
    eventDay: day,
    allDay: series.template.allDay,
    startLocal: times.startLocal,
    endLocal: times.endLocal,
    cancelled: false,
    version: 1,
  })
  return id
}

/**
 * 创建重复日程时立刻物化起始日当天（若到期/未跳过/未生成）。
 * 到期判定复用 `repeatRule.isSeriesDueOnDay`，不另写一套规则。
 */
export function materializeEventSeriesOnDay(
  db: SqliteDatabase,
  series: EventSeriesRecord,
  day: Day,
): string | null {
  if (!isSeriesDueOnDay(series.rule, day)) return null
  const skipped = listSkippedSeriesIdsForDay(db, day)
  if (skipped.has(series.id)) return null
  const existing = findSeriesEventId(db, series.id, day)
  if (existing !== null) return existing
  const id = insertEventInstance(db, series, day)
  return findSeriesEventId(db, series.id, day) ?? id
}

/**
 * 为日历区间 `[startDay, endDay]` 物化到期的重复日程实例（`calendar.range` 事务内调用）。
 *
 * 固定查询条数（与区间天数/实例数无关）：候选规则 1 + 区间跳过键 1 + 已物化键 1；
 * 只有缺失的 `(series, day)` 才执行 INSERT OR IGNORE（写入量 = 首次到期的实例数）。
 * 到期判定复用到 `isSeriesDueOnDay`，跳过键复用 `series_skip`。
 *
 * @returns 本次新生成的实例数
 */
export function materializeEventSeriesForRange(
  db: SqliteDatabase,
  startDay: Day,
  endDay: Day,
): number {
  const eventSeries = listEventSeriesInRange(db, startDay, endDay)
  if (eventSeries.length === 0) return 0

  const endDayExclusive = addDays(endDay, 1)
  const skipped = listSeriesSkipsInRange(db, startDay, endDay)
  const materialized = listSeriesEventKeysInRange(db, startDay, endDayExclusive)

  let created = 0
  for (const series of eventSeries) {
    const firstDay = startDay > series.rule.startDay ? startDay : series.rule.startDay
    const untilDay = series.rule.untilDay
    const lastDay = untilDay !== null && untilDay < endDay ? untilDay : endDay

    for (let day = firstDay; day <= lastDay; day = addDays(day, 1)) {
      const key = seriesOriginKey(series.id, day)
      if (skipped.has(key) || materialized.has(key)) continue
      if (!isSeriesDueOnDay(series.rule, day)) continue
      insertEventInstance(db, series, day)
      materialized.add(key)
      created += 1
    }
  }
  return created
}
