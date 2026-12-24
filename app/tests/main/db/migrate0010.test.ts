import { afterEach, describe, expect, it } from 'vitest'

import { createTempDatabase, TEST_DAY } from '../helpers/database'

/**
 * 迁移 0010（timer_daily_focus / app_settings）：十六级迁移成功、默认设置行与 CHECK 生效。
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

describe('迁移 0010：番茄钟与设置', () => {
  it('十六级迁移成功、两张表就位、app_settings 默认行已初始化', async () => {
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

    const columnNames = (table: string) =>
      (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map(
        (row) => row.name,
      )
    expect(columnNames('timer_daily_focus')).toEqual(['day', 'focus_ms'])
    expect(columnNames('app_settings')).toEqual([
      'id',
      'focus_min',
      'rest_min',
      'sound_enabled',
      'animation_enabled',
      'default_preset_id',
    ])

    // 0013 追加 default_preset_id（ALTER）；0010 自身默认值不变。
    expect(db.prepare('SELECT * FROM app_settings').all()).toEqual([
      {
        id: 1,
        focus_min: 25,
        rest_min: 5,
        sound_enabled: 1,
        animation_enabled: 1,
        default_preset_id: null,
      },
    ])
  })

  it('timer_daily_focus：focus_ms 非负 CHECK；day 主键唯一', async () => {
    const temp = await openMigrated()
    const { db } = temp

    expect(() =>
      db
        .prepare('INSERT INTO timer_daily_focus (day, focus_ms) VALUES (?, ?)')
        .run(TEST_DAY, 60_000),
    ).not.toThrow()
    expect(() =>
      db.prepare('INSERT INTO timer_daily_focus (day, focus_ms) VALUES (?, ?)').run(TEST_DAY, 0),
    ).toThrowError(/UNIQUE constraint failed/)
    expect(() =>
      db
        .prepare('INSERT INTO timer_daily_focus (day, focus_ms) VALUES (?, ?)')
        .run('2026-12-11', -1),
    ).toThrowError(/CHECK constraint failed/)
  })

  it('app_settings：id 只能为 1，分钟范围与开关枚举受 CHECK 约束', async () => {
    const temp = await openMigrated()
    const { db } = temp
    const insert = (params: {
      id: number
      focusMin?: number
      restMin?: number
      sound?: number
      animation?: number
    }) =>
      db
        .prepare(
          `INSERT INTO app_settings (id, focus_min, rest_min, sound_enabled, animation_enabled)
           VALUES (@id, @focusMin, @restMin, @sound, @animation)
           ON CONFLICT (id) DO NOTHING`,
        )
        .run({
          id: params.id,
          focusMin: params.focusMin ?? 25,
          restMin: params.restMin ?? 5,
          sound: params.sound ?? 1,
          animation: params.animation ?? 1,
        })

    expect(() => insert({ id: 2 })).toThrowError(/CHECK constraint failed/)
    expect(() => insert({ id: 1, focusMin: 0 })).toThrowError(/CHECK constraint failed/)
    expect(() => insert({ id: 1, focusMin: 181 })).toThrowError(/CHECK constraint failed/)
    expect(() => insert({ id: 1, restMin: 0 })).toThrowError(/CHECK constraint failed/)
    expect(() => insert({ id: 1, restMin: 61 })).toThrowError(/CHECK constraint failed/)
    expect(() => insert({ id: 1, sound: 2 })).toThrowError(/CHECK constraint failed/)
    expect(() => insert({ id: 1, animation: -1 })).toThrowError(/CHECK constraint failed/)
    // 默认行仍完好。
    expect(db.prepare('SELECT focus_min, rest_min FROM app_settings WHERE id = 1').get()).toEqual({
      focus_min: 25,
      rest_min: 5,
    })
  })
})
