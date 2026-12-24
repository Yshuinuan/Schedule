import { randomUUID } from 'node:crypto'

import type { Database as SqliteDatabase } from 'better-sqlite3'

import type {
  CreateEventSeriesInput,
  CreateRepeatInput,
  Day,
  RepeatFrequency,
  RepeatRuleDto,
  SeriesDto,
  UpdateTaskRuleInput,
} from '../../shared/api'
import { isValidDay } from '../../shared/date'
import { firstOccurrence } from '../../shared/repeatRule'
import { formatRepeatRule } from '../../shared/repeat'
import { throwAppError } from '../../shared/validation'
import { withImmediateTransaction } from '../db/connection'
import { deleteSeriesEventInstance } from '../db/repositories/eventRepository'
import {
  deleteMaterializedInstance,
  findRepeatInstanceId,
  findSeriesById,
  insertSeries,
  insertSeriesSkip,
  type EventSeriesRecord,
  type EventTemplate,
  type RepeatTemplate,
  type TaskSeriesRecord,
} from '../db/repositories/seriesRepository'
import type { Clock } from './clock'
import {
  MAX_BODY_MD_LENGTH,
  MAX_ESTIMATE_MIN,
  MAX_TITLE_LENGTH,
  MIN_ESTIMATE_MIN,
  MIN_TITLE_LENGTH,
  PRIORITY_VALUES,
} from './itemService'
import { isValidHourMinute } from './localDateTime'
import { materializeEventSeriesOnDay, materializeSeriesOnDay, reconcileTaskCards } from './seriesMaterializer'

/**
 * 重复任务规则服务（阶段 2 子波 7）。
 *
 * - `create`：严格校验规则 → 写 series（模板快照）→ 立刻物化起始日当天（若到期）；
 *   返回的 `ruleLabel` 唯一来源是 `shared/repeat.ts` 的 `formatRepeatRule`。
 * - `skip`：幂等写 `series_skip` 屏蔽键；若该日已生成实例，删除实例与其卡片，
 *   不影响其它日期，也不影响之后的到期日。
 *
 * 规则到期判定与物化在 `repeatRule.ts` / `seriesMaterializer.ts`，本文件只管校验与事务。
 */

const FREQUENCIES: readonly RepeatFrequency[] = ['daily', 'weekly']

function normalizeTitle(raw: unknown): string {
  const title = typeof raw === 'string' ? raw.trim() : ''
  if (title.length < MIN_TITLE_LENGTH) {
    throwAppError('INVALID_INPUT', '重复任务标题不能为空', false)
  }
  if (title.length > MAX_TITLE_LENGTH) {
    throwAppError('INVALID_INPUT', `重复任务标题不能超过 ${MAX_TITLE_LENGTH} 个字符`, false)
  }
  return title
}

function normalizeBodyMd(raw: unknown): string {
  const bodyMd = raw ?? ''
  if (typeof bodyMd !== 'string') {
    throwAppError('INVALID_INPUT', '重复任务正文必须是文本', false)
  }
  if (bodyMd.length > MAX_BODY_MD_LENGTH) {
    throwAppError('INVALID_INPUT', `重复任务正文不能超过 ${MAX_BODY_MD_LENGTH} 个字符`, false)
  }
  return bodyMd
}

function normalizePriority(raw: number | undefined): number {
  const priority = raw ?? 0
  if (!Number.isInteger(priority) || !(PRIORITY_VALUES as readonly number[]).includes(priority)) {
    throwAppError('INVALID_INPUT', '优先级只能是 0（未设置）、1（低）、2（中）、3（高）', false)
  }
  return priority
}

function normalizeEstimateMin(raw: number | null | undefined): number | null {
  const estimateMin = raw ?? null
  if (estimateMin === null) return null
  if (!Number.isInteger(estimateMin)) {
    throwAppError('INVALID_INPUT', '预计工作量必须是整数分钟', false)
  }
  if (estimateMin < MIN_ESTIMATE_MIN || estimateMin > MAX_ESTIMATE_MIN) {
    throwAppError(
      'INVALID_INPUT',
      `预计工作量必须在 ${MIN_ESTIMATE_MIN}–${MAX_ESTIMATE_MIN} 分钟之间`,
      false,
    )
  }
  return estimateMin
}

/**
 * 校验并归一化重复规则：
 * - startDay / untilDay 合法，untilDay 为 null 或 >= startDay；
 * - intervalN 必须是 >=1 的整数；
 * - daily：weekdays 必须为空数组；
 * - weekly：weekdays 非空、每项 0–6、去重且升序（0 = 周日）。
 */
export function normalizeRepeatRule(raw: RepeatRuleDto): RepeatRuleDto {
  if (raw === null || typeof raw !== 'object') {
    throwAppError('INVALID_INPUT', '重复规则不能为空', false)
  }
  if (!isValidDay(raw.startDay)) {
    throwAppError('INVALID_INPUT', '规则起始日必须是合法的本地日期（YYYY-MM-DD）', false)
  }
  if (raw.untilDay !== null && !isValidDay(raw.untilDay)) {
    throwAppError('INVALID_INPUT', '规则结束日必须是 null 或合法的本地日期', false)
  }
  if (raw.untilDay !== null && raw.untilDay < raw.startDay) {
    throwAppError('INVALID_INPUT', '规则结束日不能早于起始日', false)
  }
  if (!FREQUENCIES.includes(raw.frequency)) {
    throwAppError('INVALID_INPUT', '重复频率只能是 daily 或 weekly', false)
  }
  if (!Number.isInteger(raw.intervalN) || raw.intervalN < 1) {
    throwAppError('INVALID_INPUT', '重复间隔必须是大于等于 1 的整数', false)
  }

  const rawWeekdays = Array.isArray(raw.weekdays) ? raw.weekdays : null

  if (raw.frequency === 'daily') {
    if (rawWeekdays !== null && rawWeekdays.length > 0) {
      throwAppError('INVALID_INPUT', '每日重复规则不能指定星期', false)
    }
    return {
      startDay: raw.startDay,
      untilDay: raw.untilDay,
      frequency: 'daily',
      intervalN: raw.intervalN,
      weekdays: [],
    }
  }

  if (rawWeekdays === null || rawWeekdays.length === 0) {
    throwAppError('INVALID_INPUT', '每周重复规则至少要选择一个星期', false)
  }
  let previous = -1
  for (const weekday of rawWeekdays) {
    if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) {
      throwAppError(
        'INVALID_INPUT',
        '星期取值必须是 0–6 的整数（0=周日、1=周一…6=周六）',
        false,
      )
    }
    if (weekday <= previous) {
      throwAppError('INVALID_INPUT', '星期必须去重并按升序排列', false)
    }
    previous = weekday
  }
  return {
    startDay: raw.startDay,
    untilDay: raw.untilDay,
    frequency: 'weekly',
    intervalN: raw.intervalN,
    weekdays: [...rawWeekdays],
  }
}

/** 规则模板（写入 template_json 的字段快照）。 */
export type RepeatTemplateInput = RepeatTemplate

/** 重复日程模板的归一化输入（时刻为仅时分 'HH:mm'；非全天时必填）。 */
function normalizeEventTimes(
  rawAllDay: unknown,
  rawStart: string | null | undefined,
  rawEnd: string | null | undefined,
): { readonly allDay: boolean; readonly startLocalTime: string | null; readonly endLocalTime: string | null } {
  if (typeof rawAllDay !== 'boolean') {
    throwAppError('INVALID_INPUT', '全天标记必须是布尔值', false)
  }
  if (rawAllDay) {
    if (rawStart != null || rawEnd != null) {
      throwAppError('INVALID_INPUT', '全天重复日程不能带开始/结束时刻', false)
    }
    return { allDay: true, startLocalTime: null, endLocalTime: null }
  }
  if (rawStart == null || rawEnd == null) {
    throwAppError('INVALID_INPUT', '非全天重复日程必须同时填写开始与结束时刻', false)
  }
  if (!isValidHourMinute(rawStart)) {
    throwAppError('INVALID_INPUT', '开始时刻必须是 24 小时制 HH:mm（00:00–23:59）', false)
  }
  if (!isValidHourMinute(rawEnd)) {
    throwAppError('INVALID_INPUT', '结束时刻必须是 24 小时制 HH:mm（00:00–23:59）', false)
  }
  if (rawEnd <= rawStart) {
    throwAppError('INVALID_INPUT', '结束时刻必须晚于开始时刻（不支持跨午夜的重复日程）', false)
  }
  return { allDay: false, startLocalTime: rawStart, endLocalTime: rawEnd }
}

function normalizeEventDescription(raw: unknown): string {
  const description = raw ?? ''
  if (typeof description !== 'string') {
    throwAppError('INVALID_INPUT', '重复日程说明必须是文本', false)
  }
  if (description.length > MAX_BODY_MD_LENGTH) {
    throwAppError('INVALID_INPUT', `重复日程说明不能超过 ${MAX_BODY_MD_LENGTH} 个字符`, false)
  }
  return description
}

/** 重复规则服务对外接口（IPC handler 消费）。 */
export interface SeriesService {
  create(input: CreateRepeatInput): SeriesDto
  updateTaskRule(input: UpdateTaskRuleInput): Day
  createEvent(input: CreateEventSeriesInput): SeriesDto
  skip(input: { seriesId: string; originDay: Day }): void
}

export interface SeriesServiceDeps {
  readonly db: SqliteDatabase
  readonly clock: Clock
}

export function createSeriesService({ db, clock }: SeriesServiceDeps): SeriesService {
  return {
    create(input) {
      const title = normalizeTitle(input.title)
      const bodyMd = normalizeBodyMd(input.bodyMd)
      const priority = normalizePriority(input.priority)
      const estimateMin = normalizeEstimateMin(input.estimateMin)
      const rule = normalizeRepeatRule(input.rule)
      const template: RepeatTemplate = { title, bodyMd, priority, estimateMin }

      return withImmediateTransaction(db, () => {
        const seriesId = randomUUID()
        insertSeries(db, {
          id: seriesId,
          kind: 'task',
          startDay: rule.startDay,
          untilDay: rule.untilDay,
          frequency: rule.frequency,
          intervalN: rule.intervalN,
          weekdays: rule.weekdays,
          templateJson: JSON.stringify(template),
          version: 1,
        })

        // 立刻物化起始日当天（若当天到期；周规则下起始日星期不在勾选内时不生成）。
        const record: TaskSeriesRecord = { id: seriesId, kind: 'task', rule, template, version: 1 }
        materializeSeriesOnDay(db, record, rule.startDay, clock.now().toISOString())

        return {
          id: seriesId,
          kind: 'task',
          rule,
          ruleLabel: formatRepeatRule(rule),
          version: 1,
        }
      })
    },

    createEvent(input) {
      const title = normalizeTitle(input.title)
      const description = normalizeEventDescription(input.description)
      const times = normalizeEventTimes(input.allDay, input.startLocalTime, input.endLocalTime)
      const rule = normalizeRepeatRule(input.rule)
      const template: EventTemplate = {
        title,
        description,
        allDay: times.allDay,
        startLocalTime: times.startLocalTime,
        endLocalTime: times.endLocalTime,
      }

      return withImmediateTransaction(db, () => {
        const seriesId = randomUUID()
        insertSeries(db, {
          id: seriesId,
          kind: 'event',
          startDay: rule.startDay,
          untilDay: rule.untilDay,
          frequency: rule.frequency,
          intervalN: rule.intervalN,
          weekdays: rule.weekdays,
          templateJson: JSON.stringify(template),
          version: 1,
        })

        // 立刻物化起始日当天（若到期；周规则下起始日星期不在勾选内时不生成）。
        const record: EventSeriesRecord = {
          id: seriesId,
          kind: 'event',
          rule,
          template,
          version: 1,
        }
        materializeEventSeriesOnDay(db, record, rule.startDay)

        return {
          id: seriesId,
          kind: 'event',
          rule,
          ruleLabel: formatRepeatRule(rule),
          version: 1,
        }
      })
    },

    updateTaskRule(input) {
      const rule = normalizeRepeatRule(input.rule)
      return withImmediateTransaction(db, () => {
        const series = findSeriesById(db, input.seriesId)
        if (!series || series.kind !== 'task') throwAppError('INVALID_INPUT', '找不到该重复任务', false)
        if (series.version !== input.expectedVersion) {
          throwAppError('STALE_VERSION', '重复日期已变化，请重新打开后修改', false)
        }
        const skipped = db.prepare('SELECT origin_day FROM series_skip WHERE series_id = ?')
          .pluck().all(series.id) as Day[]
        const first = firstOccurrence(rule, new Set(skipped))
        if (!first) throwAppError('INVALID_INPUT', '所选范围内没有可生成的便签，请检查星期、结束日和已跳过的日期', false)
        db.prepare(`UPDATE series SET start_day = @startDay, until_day = @untilDay,
          frequency = @frequency, interval_n = @intervalN, weekdays = @weekdays, version = version + 1
          WHERE id = @id`).run({ ...rule, id:series.id, weekdays:JSON.stringify(rule.weekdays) })
        reconcileTaskCards(db, { ...series, rule }, first, clock.now().toISOString())
        return first
      })
    },

    skip(input) {
      return withImmediateTransaction(db, () => {
        const series = findSeriesById(db, input.seriesId)
        if (series === null) {
          throwAppError('INVALID_INPUT', '要跳过的重复规则不存在', false)
        }
        if (!isValidDay(input.originDay)) {
          throwAppError('INVALID_INPUT', '要跳过的日期必须是合法的本地日期（YYYY-MM-DD）', false)
        }

        // 幂等：屏蔽键已存在时 DO NOTHING；已生成实例则删除该实例与其当天卡片，
        // 重复日程则删除该次已物化的 fixed_event 实例（不影响其它日期）。
        insertSeriesSkip(db, series.id, input.originDay, clock.now().toISOString())
        if (series.kind === 'task') {
          const instanceId = findRepeatInstanceId(db, series.id, input.originDay)
          if (instanceId !== null) {
            deleteMaterializedInstance(db, instanceId)
          }
        } else {
          deleteSeriesEventInstance(db, series.id, input.originDay)
        }
      })
    },
  }
}
