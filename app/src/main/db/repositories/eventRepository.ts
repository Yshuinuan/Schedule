import type { Database as SqliteDatabase } from 'better-sqlite3'

import type { Day, FixedEventDto } from '../../../shared/api'
import { seriesOriginKey } from './seriesRepository'

/**
 * fixed_event 表仓储：单次固定日程读写（重复日程实例由波 2 物化后复用本表/DTO）。
 * 只做 SQL 与 snake_case ↔ camelCase 映射，时间边界校验在 calendarService。
 */

interface FixedEventRow {
  readonly id: string
  readonly series_id: string | null
  readonly origin_day: Day
  readonly title: string
  readonly description: string
  readonly event_day: Day
  readonly all_day: number
  readonly course_week: number | null
  readonly course_teacher: string
  readonly course_location: string
  readonly is_point: number
  readonly start_local: string | null
  readonly end_local: string | null
  readonly cancelled: number
  readonly version: number
}

const COLUMNS = `
  id, series_id, origin_day, title, description, event_day,
  course_week, course_teacher, course_location, is_point, all_day, start_local, end_local, cancelled, version
`

function mapFixedEventRow(row: FixedEventRow): FixedEventDto {
  return {
    id: row.id,
    ...(row.course_week != null ? { course: { week: row.course_week, teacher: row.course_teacher, location: row.course_location } } : {}),
    seriesId: row.series_id,
    originDay: row.origin_day,
    title: row.title,
    description: row.description,
    eventDay: row.event_day,
    allDay: row.all_day === 1,
    ...(row.is_point ? { isPoint: true } : {}),
    startLocal: row.start_local,
    endLocal: row.end_local,
    cancelled: row.cancelled === 1,
    version: row.version,
  }
}

export interface InsertFixedEventParams {
  readonly course?: FixedEventDto['course']
  readonly id: string
  readonly seriesId: string | null
  readonly originDay: Day
  readonly title: string
  readonly description: string
  readonly eventDay: Day
  readonly allDay: boolean
  readonly isPoint?: boolean
  readonly startLocal: string | null
  readonly endLocal: string | null
  readonly cancelled: boolean
  readonly version: number
}

/** 新建固定日程，返回落库 DTO。 */
export function insertFixedEvent(
  db: SqliteDatabase,
  params: InsertFixedEventParams,
): FixedEventDto {
  db.prepare(
    `INSERT INTO fixed_event
       (id, series_id, origin_day, title, description, event_day,
        course_week, course_teacher, course_location, is_point, all_day, start_local, end_local, cancelled, version)
     VALUES
       (@id, @seriesId, @originDay, @title, @description, @eventDay,
        @week, @teacher, @location, @isPoint, @allDay, @startLocal, @endLocal, @cancelled, @version)`,
  ).run({
    id: params.id,
    seriesId: params.seriesId,
    originDay: params.originDay,
    title: params.title,
    description: params.description,
    eventDay: params.eventDay,
    allDay: params.allDay ? 1 : 0,
    week: params.course?.week ?? null,
    teacher: params.course?.teacher ?? '',
    location: params.course?.location ?? '',
    isPoint: params.isPoint ? 1 : 0,
    startLocal: params.startLocal,
    endLocal: params.endLocal,
    cancelled: params.cancelled ? 1 : 0,
    version: params.version,
  })
  return {
    id: params.id,
    seriesId: params.seriesId,
    originDay: params.originDay,
    title: params.title,
    description: params.description,
    eventDay: params.eventDay,
    allDay: params.allDay,
    ...(params.course ? { course: params.course } : {}),
    ...(params.isPoint ? { isPoint: true } : {}),
    startLocal: params.startLocal,
    endLocal: params.endLocal,
    cancelled: params.cancelled,
    version: params.version,
  }
}

/** 按 id 取固定日程；不存在返回 null。 */
export function findFixedEventById(
  db: SqliteDatabase,
  eventId: string,
): FixedEventDto | null {
  const row = db
    .prepare(`SELECT ${COLUMNS} FROM fixed_event WHERE id = ?`)
    .get(eventId) as FixedEventRow | undefined
  return row === undefined ? null : mapFixedEventRow(row)
}

export interface UpdateFixedEventParams {
  readonly course?: FixedEventDto['course']
  readonly id: string
  readonly originDay: Day
  readonly title: string
  readonly description: string
  readonly eventDay: Day
  readonly allDay: boolean
  readonly isPoint?: boolean
  readonly startLocal: string | null
  readonly endLocal: string | null
  readonly expectedVersion: number
}

/** 改期/改内容：`WHERE id=? AND version=?` 乐观并发，version+1；返回受影响行数。 */
export function updateFixedEvent(
  db: SqliteDatabase,
  params: UpdateFixedEventParams,
): number {
  return db
    .prepare(
      `UPDATE fixed_event
       SET course_week = @week, course_teacher = @teacher, course_location = @location,
           origin_day = @originDay,
           title = @title,
           description = @description,
           event_day = @eventDay,
           is_point = @isPoint,
           all_day = @allDay,
           start_local = @startLocal,
           end_local = @endLocal,
           version = version + 1
       WHERE id = @id AND version = @expectedVersion`,
    )
    .run({
      id: params.id,
      week: params.course?.week ?? null,
      teacher: params.course?.teacher ?? '',
      location: params.course?.location ?? '',
      originDay: params.originDay,
      title: params.title,
      description: params.description,
      eventDay: params.eventDay,
      allDay: params.allDay ? 1 : 0,
      isPoint: params.isPoint ? 1 : 0,
      startLocal: params.startLocal,
      endLocal: params.endLocal,
      expectedVersion: params.expectedVersion,
    }).changes
}

/** 永久删除固定日程（带版本校验）；返回受影响行数。 */
export function deleteFixedEvent(
  db: SqliteDatabase,
  eventId: string,
  expectedVersion: number,
): number {
  return db
    .prepare('DELETE FROM fixed_event WHERE id = ? AND version = ?')
    .run(eventId, expectedVersion).changes
}

/**
 * 区间内（`event_day ∈ [startDay, endDayExclusive)`）未取消的固定日程，批量一次查询。
 * 排序：日期 → 全天在前 → 开始时间 → id，保证日历渲染稳定。
 */
export function listFixedEventsInRange(
  db: SqliteDatabase,
  startDay: Day,
  endDayExclusive: Day,
): FixedEventDto[] {
  const rows = db
    .prepare(
      `SELECT ${COLUMNS} FROM fixed_event
       WHERE event_day >= @startDay
         AND event_day < @endDayExclusive
         AND cancelled = 0
       ORDER BY event_day ASC,
                start_local IS NULL DESC,
                start_local ASC,
                id ASC`,
    )
    .all({ startDay, endDayExclusive }) as FixedEventRow[]
  return rows.map(mapFixedEventRow)
}

/**
 * 幂等插入重复日程实例：`INSERT OR IGNORE` 依赖 `(series_id, origin_day)` 唯一索引，
 * 已存在则静默跳过（返回 false），避免物化前先读一次造成 N+1。
 */
export function insertFixedEventIfAbsent(
  db: SqliteDatabase,
  params: InsertFixedEventParams,
): boolean {
  const changes = db
    .prepare(
      `INSERT OR IGNORE INTO fixed_event
         (id, series_id, origin_day, title, description, event_day,
          all_day, start_local, end_local, cancelled, version)
       VALUES
         (@id, @seriesId, @originDay, @title, @description, @eventDay,
          @allDay, @startLocal, @endLocal, @cancelled, @version)`,
    )
    .run({
      id: params.id,
      seriesId: params.seriesId,
      originDay: params.originDay,
      title: params.title,
      description: params.description,
      eventDay: params.eventDay,
      allDay: params.allDay ? 1 : 0,
      startLocal: params.startLocal,
      endLocal: params.endLocal,
      cancelled: params.cancelled ? 1 : 0,
      version: params.version,
    }).changes
  return changes > 0
}

/**
 * 区间内已物化的重复日程实例键集合（`(series_id, origin_day)`，一次查询）。
 * 物化时先读一次这个集合，已存在的不再执行插入（保持 range 查询次数固定）。
 */
export function listSeriesEventKeysInRange(
  db: SqliteDatabase,
  startDay: Day,
  endDayExclusive: Day,
): Set<string> {
  const rows = db
    .prepare(
      `SELECT series_id, origin_day FROM fixed_event
       WHERE series_id IS NOT NULL
         AND origin_day >= @startDay
         AND origin_day < @endDayExclusive`,
    )
    .all({ startDay, endDayExclusive }) as Array<{
    readonly series_id: string
    readonly origin_day: Day
  }>
  return new Set(rows.map((row) => seriesOriginKey(row.series_id, row.origin_day)))
}

/** 某规则某日已物化的实例 id；不存在返回 null（创建规则时立刻物化用）。 */
export function findSeriesEventId(
  db: SqliteDatabase,
  seriesId: string,
  originDay: Day,
): string | null {
  const row = db
    .prepare(
      `SELECT id FROM fixed_event WHERE series_id = ? AND origin_day = ?`,
    )
    .get(seriesId, originDay) as { readonly id: string } | undefined
  return row?.id ?? null
}

/** 删除某规则某日已物化的实例（skip「跳过这一次」用）；返回删除行数。 */
export function deleteSeriesEventInstance(
  db: SqliteDatabase,
  seriesId: string,
  originDay: Day,
): number {
  return db
    .prepare('DELETE FROM fixed_event WHERE series_id = ? AND origin_day = ?')
    .run(seriesId, originDay).changes
}
