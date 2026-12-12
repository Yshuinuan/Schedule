import { rmSync } from 'node:fs'

import type { Database as SqliteDatabase } from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { AppError, RepeatRuleDto } from '../../../src/shared/api'
import { formatRepeatRule } from '../../../src/shared/repeat'
import { AppErrorException } from '../../../src/shared/validation'
import { openDatabase } from '../../../src/main/db/connection'
import {
  createCalendarService,
  type CalendarService,
} from '../../../src/main/services/calendarService'
import { createSeriesService, type SeriesService } from '../../../src/main/services/seriesService'
import {
  createTempDatabase,
  TEST_DAY,
  type TempDatabase,
} from '../helpers/database'

/**
 * 重复日程（`series.createEvent` + fixed_event 物化）：
 * 全天/定时两态校验、ruleLabel、起始日立即物化、区间物化幂等、weekly/untilDay、skip。
 * 今天 = 2026-12-10（周四）。
 */

let temp: TempDatabase
let seriesService: SeriesService
let calendar: CalendarService

beforeEach(async () => {
  temp = await createTempDatabase()
  seriesService = createSeriesService({ db: temp.db, clock: temp.clock })
  calendar = createCalendarService({ db: temp.db })
})

afterEach(() => {
  temp.cleanup()
})

function captureAppError(call: () => unknown): AppError {
  try {
    call()
  } catch (error) {
    if (error instanceof AppErrorException) return error.appError
    throw error
  }
  throw new Error('期望抛出 AppErrorException，但调用成功')
}

function dailyRule(startDay: string, untilDay: string | null = null): RepeatRuleDto {
  return { startDay, untilDay, frequency: 'daily', intervalN: 1, weekdays: [] }
}

function weeklyRule(startDay: string, weekdays: number[]): RepeatRuleDto {
  return { startDay, untilDay: null, frequency: 'weekly', intervalN: 1, weekdays }
}

describe('series.createEvent：校验与标签', () => {
  it('全天重复日程：写入 kind=event、template_json 快照，ruleLabel 来自 formatRepeatRule', () => {
    const rule = dailyRule(TEST_DAY)
    const created = seriesService.createEvent({
      title: '  每日站会  ',
      description: '15 分钟',
      allDay: true,
      rule,
    })
    expect(created).toMatchObject({
      kind: 'event',
      rule,
      ruleLabel: formatRepeatRule(rule), // 「每日」
      version: 1,
    })
    expect(created.ruleLabel).toBe('每日')

    const row = temp.db
      .prepare('SELECT kind, template_json FROM series WHERE id = ?')
      .get(created.id) as { readonly kind: string; readonly template_json: string }
    expect(row.kind).toBe('event')
    expect(JSON.parse(row.template_json)).toEqual({
      title: '每日站会',
      description: '15 分钟',
      allDay: true,
      startLocalTime: null,
      endLocalTime: null,
    })

    // 起始日当天立刻物化，range 立即可见 seriesId/originDay。
    const events = calendar.range({ startDay: TEST_DAY, endDay: TEST_DAY }).events
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      seriesId: created.id,
      originDay: TEST_DAY,
      eventDay: TEST_DAY,
      title: '每日站会',
      description: '15 分钟',
      allDay: true,
      startLocal: null,
      endLocal: null,
    })
  })

  it('定时重复日程：模板存 HH:mm，实例拼出当天起止；weekly 标签正确', () => {
    const created = seriesService.createEvent({
      title: '周一例会',
      allDay: false,
      startLocalTime: '09:30',
      endLocalTime: '11:00',
      rule: weeklyRule(TEST_DAY, [1]),
    })
    expect(created.ruleLabel).toBe('每周一')

    // 起始日 12-10 是周四，不在 [周一] 内 → 起始日不物化；下周一 12-14 可物化。
    expect(calendar.range({ startDay: TEST_DAY, endDay: TEST_DAY }).events).toEqual([])
    const events = calendar.range({ startDay: '2026-12-14', endDay: '2026-12-14' }).events
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      seriesId: created.id,
      originDay: '2026-12-14',
      allDay: false,
      startLocal: '2026-12-14T09:30',
      endLocal: '2026-12-14T11:00',
    })
  })

  it('校验：endLocalTime <= startLocalTime / 非法 HH:mm / 全天带时刻 / 非全天缺时刻 → INVALID_INPUT', () => {
    const base = { title: '重复日程', allDay: false, rule: dailyRule(TEST_DAY) }
    const invalid: Array<Record<string, unknown>> = [
      { ...base, startLocalTime: '10:00', endLocalTime: '10:00' },
      { ...base, startLocalTime: '11:00', endLocalTime: '10:00' },
      { ...base, startLocalTime: '9:00', endLocalTime: '10:00' },
      { ...base, startLocalTime: '24:00', endLocalTime: '25:00' },
      { ...base, startLocalTime: '09:60', endLocalTime: '10:00' },
      { ...base, startLocalTime: null, endLocalTime: '10:00' },
      { title: '全天', allDay: true, startLocalTime: '09:00', rule: dailyRule(TEST_DAY) },
      { title: '', allDay: true, rule: dailyRule(TEST_DAY) },
      { ...base, startLocalTime: '09:00', endLocalTime: '10:00', rule: null },
    ]
    for (const input of invalid) {
      expect(captureAppError(() => seriesService.createEvent(input as never)).code).toBe(
        'INVALID_INPUT',
      )
    }
    expect(temp.db.prepare('SELECT COUNT(*) AS count FROM series').get()).toEqual({ count: 0 })
  })

  it('规则校验沿用 normalizeRepeatRule（weekly 必须选星期、untilDay 不得早于 startDay）', () => {
    expect(
      captureAppError(() =>
        seriesService.createEvent({
          title: '缺星期',
          allDay: true,
          rule: weeklyRule(TEST_DAY, []),
        }),
      ).code,
    ).toBe('INVALID_INPUT')
    expect(
      captureAppError(() =>
        seriesService.createEvent({
          title: '结束早于开始',
          allDay: true,
          rule: dailyRule('2026-12-11', '2026-12-10'),
        }),
      ).code,
    ).toBe('INVALID_INPUT')
  })
})

describe('重复日程物化：区间到期、幂等与 skip', () => {
  it('每日规则：区间内每天一条；连续两次 range 只一条（不重复插入）', () => {
    const created = seriesService.createEvent({
      title: '晨间日记',
      allDay: true,
      rule: dailyRule(TEST_DAY),
    })
    const days = { startDay: TEST_DAY, endDay: '2026-12-12' }

    const first = calendar.range(days).events
    expect(first.map((event) => event.originDay)).toEqual([
      '2026-12-10',
      '2026-12-11',
      '2026-12-12',
    ])
    expect(first.every((event) => event.seriesId === created.id)).toBe(true)

    const second = calendar.range(days).events
    expect(second.map((event) => event.id)).toEqual(first.map((event) => event.id))
    expect(
      temp.db
        .prepare('SELECT COUNT(*) AS count FROM fixed_event WHERE series_id = ?')
        .get(created.id),
    ).toEqual({ count: 3 })
  })

  it('每周一：区间内只物化周一；untilDay 之后不再生成', () => {
    const mondaySeries = seriesService.createEvent({
      title: '每周一复盘',
      allDay: true,
      rule: weeklyRule(TEST_DAY, [1]),
    })
    const range = calendar.range({ startDay: TEST_DAY, endDay: '2026-12-20' })
    expect(
      range.events.map((event) => `${event.seriesId === mondaySeries.id}:${event.originDay}`),
    ).toEqual(['true:2026-12-14'])

    const bounded = seriesService.createEvent({
      title: '只到 11 号',
      allDay: true,
      rule: dailyRule(TEST_DAY, '2026-12-11'),
    })
    const events = calendar.range({ startDay: TEST_DAY, endDay: '2026-12-14' }).events
    const boundedEvents = events.filter((event) => event.seriesId === bounded.id)
    expect(boundedEvents.map((event) => event.originDay)).toEqual(['2026-12-10', '2026-12-11'])
  })

  it('skip 后该次不再生成、其它日期仍生成；skip 前已物化的实例被删除', () => {
    const created = seriesService.createEvent({
      title: '被跳过的重复日程',
      allDay: true,
      rule: dailyRule(TEST_DAY),
    })
    expect(
      calendar.range({ startDay: TEST_DAY, endDay: '2026-12-12' }).events,
    ).toHaveLength(3)

    seriesService.skip({ seriesId: created.id, originDay: '2026-12-11' })
    const afterSkip = calendar.range({ startDay: TEST_DAY, endDay: '2026-12-12' }).events
    expect(afterSkip.map((event) => event.originDay)).toEqual(['2026-12-10', '2026-12-12'])
    // skip 是幂等的；再次 range 仍不生成被跳过的这一次。
    seriesService.skip({ seriesId: created.id, originDay: '2026-12-11' })
    expect(
      calendar.range({ startDay: TEST_DAY, endDay: '2026-12-12' }).events.map((event) => event.originDay),
    ).toEqual(['2026-12-10', '2026-12-12'])
    expect(
      temp.db
        .prepare('SELECT COUNT(*) AS count FROM fixed_event WHERE series_id = ? AND origin_day = ?')
        .get(created.id, '2026-12-11'),
    ).toEqual({ count: 0 })
  })

  it('关库重开后仍幂等：不重复插入', () => {
    const created = seriesService.createEvent({
      title: '重启幂等',
      allDay: true,
      rule: dailyRule(TEST_DAY),
    })
    expect(
      calendar.range({ startDay: TEST_DAY, endDay: '2026-12-12' }).events,
    ).toHaveLength(3)

    temp.handle.close()
    const reopened = openDatabase(temp.databaseFile)
    try {
      const reopenedCalendar = createCalendarService({ db: reopened.db })
      const events = reopenedCalendar.range({ startDay: TEST_DAY, endDay: '2026-12-12' }).events
      expect(events).toHaveLength(3)
      expect(events.every((event) => event.seriesId === created.id)).toBe(true)
    } finally {
      reopened.close()
    }
    rmSync(temp.root, { recursive: true, force: true })
  })

  it('查询次数固定：series 候选与物化键各批量一次，不随实例数放大', () => {
    seriesService.createEvent({
      title: '固定查询次数',
      allDay: true,
      rule: dailyRule(TEST_DAY),
    })
    // 预热：先物化 12-10…12-14。
    calendar.range({ startDay: TEST_DAY, endDay: '2026-12-14' })

    const counting = createCountingDatabase(temp.db)
    const countingCalendar = createCalendarService({ db: counting.db })
    countingCalendar.range({ startDay: TEST_DAY, endDay: TEST_DAY })
    const countOneDay = counting.prepareCount()

    countingCalendar.range({ startDay: TEST_DAY, endDay: '2026-12-14' })
    const countFiveDays = counting.prepareCount() - countOneDay

    expect(countFiveDays).toBe(countOneDay)
    // events 1 + deadlines 1 + blocks 1 + series 候选 1 + skip 键 1 + 已物化键 1。
    expect(countOneDay).toBeLessThanOrEqual(8)
  })
})

/** 统计 `db.prepare` 调用次数的代理。 */
function createCountingDatabase(target: SqliteDatabase): {
  db: SqliteDatabase
  prepareCount(): number
} {
  let count = 0
  const proxy = new Proxy(target, {
    get(obj, property) {
      const value = Reflect.get(obj, property, obj)
      if (property === 'prepare' && typeof value === 'function') {
        return (...args: unknown[]) => {
          count += 1
          return (value as (...innerArgs: unknown[]) => unknown).apply(obj, args)
        }
      }
      if (typeof value === 'function') {
        return (value as (...innerArgs: unknown[]) => unknown).bind(obj)
      }
      return value
    },
  }) as SqliteDatabase
  return { db: proxy, prepareCount: () => count }
}
