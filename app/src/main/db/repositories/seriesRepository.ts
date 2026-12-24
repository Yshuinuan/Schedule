import type { Database as SqliteDatabase } from 'better-sqlite3'

import type { Day, RepeatFrequency, RepeatRuleDto, SeriesDto } from '../../../shared/api'
import { formatRepeatRule } from '../../../shared/repeat'

/**
 * series / series_skip 仓储：重复规则读写与物化器所需批量查询。
 *
 * 规则里的 `weekdays` 在库中存 JSON 数组文本；模板 `template_json` 存
 * `{title, bodyMd, priority, estimateMin}`（创建规则时的任务字段快照）。
 */

/** 重复规则种类：`task` = 重复任务（物化 item 实例）；`event` = 重复日程（物化 fixed_event 实例）。 */
export type SeriesKind = 'task' | 'event'

/** 重复任务模板（创建规则时写入 template_json 的字段快照）。 */
export interface RepeatTemplate {
  readonly title: string
  readonly bodyMd: string
  readonly priority: number
  readonly estimateMin: number | null
}

/** 重复日程模板（template_json 快照；时刻为仅时分的 'HH:mm'，跨午夜不支持）。 */
export interface EventTemplate {
  readonly title: string
  readonly description: string
  readonly allDay: boolean
  readonly startLocalTime: string | null
  readonly endLocalTime: string | null
}

/** 领域层的一条规则记录（task/event 的模板形状不同，用可辨识联合表达）。 */
export interface TaskSeriesRecord {
  readonly id: string
  readonly kind: 'task'
  readonly rule: RepeatRuleDto
  readonly template: RepeatTemplate
  readonly version: number
}

export interface EventSeriesRecord {
  readonly id: string
  readonly kind: 'event'
  readonly rule: RepeatRuleDto
  readonly template: EventTemplate
  readonly version: number
}

export type SeriesRecord = TaskSeriesRecord | EventSeriesRecord

interface SeriesRow {
  readonly id: string
  readonly kind: string
  readonly start_day: Day
  readonly until_day: Day | null
  readonly frequency: RepeatFrequency
  readonly interval_n: number
  readonly weekdays: string
  readonly template_json: string
  readonly version: number
}

const SERIES_COLUMNS = `
  id, kind, start_day, until_day, frequency, interval_n, weekdays, template_json, version
`

function parseWeekdays(text: string): number[] {
  try {
    const parsed: unknown = JSON.parse(text)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((value): value is number => Number.isInteger(value))
  } catch {
    return []
  }
}

function parseTemplate(text: string): RepeatTemplate {
  try {
    const parsed = JSON.parse(text) as Partial<RepeatTemplate> | null
    if (parsed === null || typeof parsed !== 'object') {
      return { title: '', bodyMd: '', priority: 0, estimateMin: null }
    }
    return {
      title: typeof parsed.title === 'string' ? parsed.title : '',
      bodyMd: typeof parsed.bodyMd === 'string' ? parsed.bodyMd : '',
      priority: Number.isInteger(parsed.priority) ? (parsed.priority as number) : 0,
      estimateMin:
        typeof parsed.estimateMin === 'number' && Number.isInteger(parsed.estimateMin)
          ? parsed.estimateMin
          : null,
    }
  } catch {
    return { title: '', bodyMd: '', priority: 0, estimateMin: null }
  }
}

function parseEventTemplate(text: string): EventTemplate {
  try {
    const parsed = JSON.parse(text) as Partial<EventTemplate> | null
    if (parsed === null || typeof parsed !== 'object') {
      return { title: '', description: '', allDay: true, startLocalTime: null, endLocalTime: null }
    }
    return {
      title: typeof parsed.title === 'string' ? parsed.title : '',
      description: typeof parsed.description === 'string' ? parsed.description : '',
      allDay: parsed.allDay === true,
      startLocalTime: typeof parsed.startLocalTime === 'string' ? parsed.startLocalTime : null,
      endLocalTime: typeof parsed.endLocalTime === 'string' ? parsed.endLocalTime : null,
    }
  } catch {
    return { title: '', description: '', allDay: true, startLocalTime: null, endLocalTime: null }
  }
}

function mapSeriesRow(row: SeriesRow): SeriesRecord {
  const rule: RepeatRuleDto = {
    startDay: row.start_day,
    untilDay: row.until_day,
    frequency: row.frequency,
    intervalN: row.interval_n,
    weekdays: parseWeekdays(row.weekdays),
  }
  if (row.kind === 'event') {
    return {
      id: row.id,
      kind: 'event',
      rule,
      template: parseEventTemplate(row.template_json),
      version: row.version,
    }
  }
  return {
    id: row.id,
    kind: 'task',
    rule,
    template: parseTemplate(row.template_json),
    version: row.version,
  }
}

export interface InsertSeriesParams {
  readonly id: string
  readonly kind: SeriesKind
  readonly startDay: Day
  readonly untilDay: Day | null
  readonly frequency: RepeatFrequency
  readonly intervalN: number
  readonly weekdays: readonly number[]
  readonly templateJson: string
  readonly version: number
}

/** 写入一条重复规则（模板序列化由服务层完成；kind 区分重复任务/重复日程）。 */
export function insertSeries(db: SqliteDatabase, params: InsertSeriesParams): void {
  db.prepare(
    `INSERT INTO series
       (id, kind, start_day, until_day, frequency, interval_n, weekdays, template_json, version)
     VALUES
       (@id, @kind, @startDay, @untilDay, @frequency, @intervalN, @weekdays, @templateJson, @version)`,
  ).run({
    id: params.id,
    kind: params.kind,
    startDay: params.startDay,
    untilDay: params.untilDay,
    frequency: params.frequency,
    intervalN: params.intervalN,
    weekdays: JSON.stringify(params.weekdays),
    templateJson: params.templateJson,
    version: params.version,
  })
}

/** 按 id 取规则；不存在返回 null。 */
export function findSeriesById(db: SqliteDatabase, seriesId: string): SeriesRecord | null {
  const row = db
    .prepare(`SELECT ${SERIES_COLUMNS} FROM series WHERE id = ?`)
    .get(seriesId) as SeriesRow | undefined
  if (row === undefined) return null
  return mapSeriesRow(row)
}

/**
 * 某日可能到期的全部规则（宽口径：start_day <= day 且 until_day 未过），按 kind 过滤。
 * 到期精算在 repeatRule.ts 的纯函数里做，避免 SQL 与业务规则两份实现。
 */
export function listSeriesActiveOnDay(
  db: SqliteDatabase,
  day: Day,
  kind: 'task',
): TaskSeriesRecord[]
export function listSeriesActiveOnDay(
  db: SqliteDatabase,
  day: Day,
  kind: 'event',
): EventSeriesRecord[]
export function listSeriesActiveOnDay(
  db: SqliteDatabase,
  day: Day,
  kind: SeriesKind,
): SeriesRecord[] {
  const rows = db
    .prepare(
      `SELECT ${SERIES_COLUMNS} FROM series
       WHERE kind = @kind
         AND start_day <= @day
         AND (until_day IS NULL OR until_day >= @day)
       ORDER BY id ASC`,
    )
    .all({ day, kind }) as SeriesRow[]
  return rows.map(mapSeriesRow)
}

/**
 * 区间内可能到期的全部重复日程规则（宽口径，一次批量查询）：
 * `kind='event'` 且 `start_day <= endDay` 且 `until_day IS NULL 或 until_day >= startDay`。
 * 逐日到期判定仍由 `repeatRule.isSeriesDueOnDay` 完成（与重复任务共用同一份规则实现）。
 */
export function listEventSeriesInRange(
  db: SqliteDatabase,
  startDay: Day,
  endDay: Day,
): EventSeriesRecord[] {
  const rows = db
    .prepare(
      `SELECT ${SERIES_COLUMNS} FROM series
       WHERE kind = 'event'
         AND start_day <= @endDay
         AND (until_day IS NULL OR until_day >= @startDay)
       ORDER BY id ASC`,
    )
    .all({ startDay, endDay }) as SeriesRow[]
  return rows.map((row) => mapSeriesRow(row) as EventSeriesRecord)
}

/** 幂等写入「跳过这一次」屏蔽键。 */
export function insertSeriesSkip(
  db: SqliteDatabase,
  seriesId: string,
  originDay: Day,
  createdAt: string,
): void {
  db.prepare(
    `INSERT INTO series_skip (series_id, origin_day, created_at)
     VALUES (?, ?, ?)
     ON CONFLICT (series_id, origin_day) DO NOTHING`,
  ).run(seriesId, originDay, createdAt)
}

/** `(seriesId, originDay)` 复合键（内存集合去重用的字符串键，避免嵌套 Map）。 */
export function seriesOriginKey(seriesId: string, originDay: Day): string {
  return `${seriesId}\u0000${originDay}`
}

/**
 * 区间内被跳过的 `(seriesId, originDay)` 键集合（重复日程区间物化用，一次查询）。
 * 逐日过滤在服务层做，避免「每天一条」的 N+1。
 */
export function listSeriesSkipsInRange(
  db: SqliteDatabase,
  startDay: Day,
  endDay: Day,
): Set<string> {
  const rows = db
    .prepare(
      `SELECT series_id, origin_day FROM series_skip
       WHERE origin_day >= @startDay AND origin_day <= @endDay`,
    )
    .all({ startDay, endDay }) as Array<{
    readonly series_id: string
    readonly origin_day: Day
  }>
  return new Set(rows.map((row) => seriesOriginKey(row.series_id, row.origin_day)))
}

/** 某日被屏蔽的 series id 集合（物化器用，单条查询）。 */
export function listSkippedSeriesIdsForDay(db: SqliteDatabase, day: Day): Set<string> {
  const rows = db
    .prepare('SELECT series_id FROM series_skip WHERE origin_day = ?')
    .all(day) as Array<{ readonly series_id: string }>
  return new Set(rows.map((row) => row.series_id))
}

/** 某日已物化过的 series id 集合（幂等：已存在则跳过）。 */
export function listMaterializedSeriesIdsForDay(db: SqliteDatabase, day: Day): Set<string> {
  const rows = db
    .prepare(
      `SELECT series_id FROM item
       WHERE kind = 'repeat' AND origin_day = ? AND series_id IS NOT NULL`,
    )
    .all(day) as Array<{ readonly series_id: string }>
  return new Set(rows.map((row) => row.series_id))
}

/** 某日某规则已生成的实例 id（skip 删除用）；不存在返回 null。 */
export function findRepeatInstanceId(
  db: SqliteDatabase,
  seriesId: string,
  originDay: Day,
): string | null {
  const row = db
    .prepare(
      `SELECT id FROM item
       WHERE kind = 'repeat' AND series_id = ? AND origin_day = ?`,
    )
    .get(seriesId, originDay) as { readonly id: string } | undefined
  return row?.id ?? null
}

/**
 * 删除某一天的重复实例及其全部附属行（skip 用）。
 *
 * 顺序：先解开 task_change 的自引用（reverses_id），再清 work_log / task_change /
 * board_card，最后删 item 本身；否则外键会阻止删除。被跳过那一天的执行记录随之删除
 * （“删除这一次”语义；其它日期实例不受影响）。
 */
export function deleteMaterializedInstance(db: SqliteDatabase, itemId: string): void {
  db.prepare('UPDATE task_change SET reverses_id = NULL WHERE item_id = ?').run(itemId)
  db.prepare('DELETE FROM work_log WHERE item_id = ?').run(itemId)
  db.prepare('DELETE FROM task_change WHERE item_id = ?').run(itemId)
  db.prepare('DELETE FROM board_card WHERE item_id = ?').run(itemId)
  db.prepare('DELETE FROM item WHERE id = ?').run(itemId)
}

/**
 * 某日板上重复实例的规则标签：itemId → formatRepeatRule(rule)。
 * 一次 join 查询、与卡片数无关；标签文案唯一来源是 shared/repeat.ts。
 */
export function listRepeatSeriesForBoardDay(
  db: SqliteDatabase,
  day: Day,
): Map<string, SeriesDto> {
  const rows = db
    .prepare(
      `SELECT i.id AS item_id, s.id AS series_id, s.version,
              s.start_day AS start_day,
              s.until_day AS until_day,
              s.frequency AS frequency,
              s.interval_n AS interval_n,
              s.weekdays AS weekdays
       FROM board_card bc
       JOIN item i ON i.id = bc.item_id
       JOIN series s ON s.id = i.series_id
       WHERE bc.board_day = @day AND i.kind = 'repeat'`,
    )
    .all({ day }) as Array<{
    readonly item_id: string
    readonly series_id: string
    readonly version: number
    readonly start_day: Day
    readonly until_day: Day | null
    readonly frequency: RepeatFrequency
    readonly interval_n: number
    readonly weekdays: string
  }>

  const result = new Map<string, SeriesDto>()
  for (const row of rows) {
    const rule = {
      startDay: row.start_day, untilDay: row.until_day, frequency: row.frequency,
      intervalN: row.interval_n, weekdays: parseWeekdays(row.weekdays),
    }
    result.set(row.item_id, { id:row.series_id, kind:'task', version:row.version, rule, ruleLabel:formatRepeatRule(rule) })
  }
  return result
}
