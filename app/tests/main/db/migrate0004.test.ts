import { afterEach, describe, expect, it } from 'vitest'

import { createTempDatabase } from '../helpers/database'

/**
 * 迁移 0004（fixed_event）：十六级迁移成功 + 时间边界 CHECK 全部生效。
 * 0001–0003 未在此重复建表（由 checksum/其它迁移测试覆盖）。
 */

const cleanupTasks: Array<() => void> = []

afterEach(() => {
  while (cleanupTasks.length > 0) cleanupTasks.pop()?.()
})

async function openMigrated() {
  const temp = await createTempDatabase()
  cleanupTasks.push(() => temp.cleanup())
  return temp
}

describe('迁移 0004：fixed_event', () => {
  it('十六级迁移成功：schema_migration 十五行、fixed_event 表与两个索引就位', async () => {
    const temp = await openMigrated()
    const { db } = temp

    expect(db.prepare('SELECT version FROM schema_migration ORDER BY version').all()).toEqual([
      { version: 1 },
      { version: 2 },
      { version: 3 },
      { version: 4 },
      { version: 5 },
      { version: 6 },
      { version: 7 },
      { version: 8 },
      { version: 9 },
      { version: 10 },
        { version: 11 },
        { version: 12 },
        { version: 13 },
        { version: 14 },
        { version: 15 },
        { version: 16 },
        { version: 17 },
        { version: 18 },
    ])

    const columns = (
      db.prepare('PRAGMA table_info(fixed_event)').all() as Array<{ name: string }>
    ).map((row) => row.name)
    expect(columns).toEqual([
      'id',
      'series_id',
      'origin_day',
      'title',
      'description',
      'event_day',
      'all_day',
      'start_local',
      'end_local',
      'cancelled',
      'version',
      'is_point',
      'course_week',
      'course_teacher',
      'course_location',
    ])

    const indexes = (
      db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%'")
        .all() as Array<{ name: string }>
    ).map((row) => row.name)
    expect(indexes).toEqual(
      expect.arrayContaining(['idx_fixed_event_event_day', 'idx_fixed_event_start_end']),
    )
  })

  it('CHECK：全天不得带时分；非全天必填且 end > start；event_day 必须等于开始日期', async () => {
    const temp = await openMigrated()
    const { db } = temp

    const insert = (params: {
      id: string
      allDay: number
      startLocal?: string | null
      endLocal?: string | null
      eventDay?: string
    }) =>
      db
        .prepare(
          `INSERT INTO fixed_event
             (id, origin_day, title, event_day, all_day, start_local, end_local)
           VALUES (@id, '2026-12-10', '日程', @eventDay, @allDay, @startLocal, @endLocal)`,
        )
        .run({
          id: params.id,
          allDay: params.allDay,
          startLocal: params.startLocal ?? null,
          endLocal: params.endLocal ?? null,
          eventDay: params.eventDay ?? '2026-12-10',
        })

    // 合法两态。
    expect(() =>
      insert({ id: 'ok-all-day', allDay: 1, eventDay: '2026-12-10' }),
    ).not.toThrow()
    expect(() =>
      insert({
        id: 'ok-timed',
        allDay: 0,
        startLocal: '2026-12-10T09:00',
        endLocal: '2026-12-10T10:30',
        eventDay: '2026-12-10',
      }),
    ).not.toThrow()
    // 跨午夜：结束可落到次日，event_day 仍按开始日。
    expect(() =>
      insert({
        id: 'ok-midnight',
        allDay: 0,
        startLocal: '2026-12-10T23:00',
        endLocal: '2026-12-11T01:00',
        eventDay: '2026-12-10',
      }),
    ).not.toThrow()

    // 全天带时分 → 拒绝。
    expect(() =>
      insert({
        id: 'bad-all-day-times',
        allDay: 1,
        startLocal: '2026-12-10T09:00',
        endLocal: null,
      }),
    ).toThrowError(/CHECK constraint failed/)
    // 非全天缺时分 → 拒绝。
    expect(() =>
      insert({ id: 'bad-timed-missing', allDay: 0, eventDay: '2026-12-10' }),
    ).toThrowError(/CHECK constraint failed/)
    // end <= start → 拒绝。
    expect(() =>
      insert({
        id: 'bad-order',
        allDay: 0,
        startLocal: '2026-12-10T10:00',
        endLocal: '2026-12-10T10:00',
        eventDay: '2026-12-10',
      }),
    ).toThrowError(/CHECK constraint failed/)
    // event_day 与开始日期不符 → 拒绝。
    expect(() =>
      insert({
        id: 'bad-day-mismatch',
        allDay: 0,
        startLocal: '2026-12-10T09:00',
        endLocal: '2026-12-10T10:00',
        eventDay: '2026-12-11',
      }),
    ).toThrowError(/CHECK constraint failed/)
    // all_day 枚举。
    expect(() =>
      insert({ id: 'bad-all-day-flag', allDay: 2, eventDay: '2026-12-10' }),
    ).toThrowError(/CHECK constraint failed/)

    // 默认值：cancelled=0、version=1。
    expect(
      db
        .prepare('SELECT cancelled, version FROM fixed_event WHERE id = ?')
        .get('ok-all-day'),
    ).toEqual({ cancelled: 0, version: 1 })

    // series_id 外键：不存在的 series 被拒绝。
    expect(() =>
      db
        .prepare(
          `INSERT INTO fixed_event (id, series_id, origin_day, title, event_day, all_day)
           VALUES ('bad-series', 'missing-series', '2026-12-10', 'x', '2026-12-10', 1)`,
        )
        .run(),
    ).toThrowError(/FOREIGN KEY constraint failed/)
  })
})
