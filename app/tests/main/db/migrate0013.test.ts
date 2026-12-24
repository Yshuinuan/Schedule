import { afterEach, describe, expect, it } from 'vitest'

import { createTempDatabase, TEST_DAY } from '../helpers/database'

/**
 * 迁移 0013（zone / zone_preset / zone_preset_zone + app_settings.default_preset_id）：
 * 十六级迁移、表/索引/外键级联、ALTER 列就位且 0010 默认设置行完好。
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

describe('迁移 0013：分区与预设', () => {
  it('十六级迁移成功；三张表、索引与 app_settings.default_preset_id（ALTER）就位', async () => {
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

    const zoneColumns = (
      db.prepare('PRAGMA table_info(zone)').all() as Array<{ name: string }>
    ).map((row) => row.name)
    expect(zoneColumns).toEqual(['id', 'day', 'name', 'color', 'x', 'y', 'w', 'h', 'z_order'])
    const zoneIndexes = (
      db.prepare('PRAGMA index_list(zone)').all() as Array<{ name: string }>
    ).map((row) => row.name)
    expect(zoneIndexes).toContain('idx_zone_day_z_order')

    const presetColumns = (
      db.prepare('PRAGMA table_info(zone_preset)').all() as Array<{ name: string }>
    ).map((row) => row.name)
    expect(presetColumns).toEqual(['id', 'name', 'created_at'])
    const presetIndexes = (
      db.prepare('PRAGMA index_list(zone_preset)').all() as Array<{ name: string; unique: number }>
    )
    expect(
      presetIndexes.some((index) => index.unique === 1 && index.name.startsWith('sqlite_autoindex')),
    ).toBe(true)

    const presetZoneColumns = (
      db.prepare('PRAGMA table_info(zone_preset_zone)').all() as Array<{ name: string }>
    ).map((row) => row.name)
    expect(presetZoneColumns).toEqual([
      'preset_id',
      'z_order',
      'name',
      'color',
      'x',
      'y',
      'w',
      'h',
    ])
    const foreignKeys = (
      db.prepare('PRAGMA foreign_key_list(zone_preset_zone)').all() as Array<{
        table: string
        on_delete: string
      }>
    )
    expect(
      foreignKeys.some(
        (fk) => fk.table === 'zone_preset' && fk.on_delete === 'CASCADE',
      ),
    ).toBe(true)

    // ALTER 新增列；0010 的默认设置行仍在、值未被改动。
    const settingsColumns = (
      db.prepare('PRAGMA table_info(app_settings)').all() as Array<{ name: string }>
    ).map((row) => row.name)
    expect(settingsColumns).toContain('default_preset_id')
    expect(db.prepare('SELECT * FROM app_settings WHERE id = 1').get()).toEqual({
      id: 1,
      focus_min: 25,
      rest_min: 5,
      sound_enabled: 1,
      animation_enabled: 1,
      default_preset_id: null,
    })
  })

  it('zone.day 外键到 board；删预设级联删条目（不涉及业务 item）', async () => {
    const temp = await openMigrated()
    const { db } = temp

    expect(() =>
      db
        .prepare(
          `INSERT INTO zone (id, day, name, color, x, y, w, h, z_order)
           VALUES ('z1', '2026-12-10', '工作', '#3366FF', 0.1, 0.1, 0.4, 0.5, 0)`,
        )
        .run(),
    ).toThrowError(/FOREIGN KEY constraint failed/)

    db.prepare("INSERT INTO board (day, created_at) VALUES (?, 'now')").run(TEST_DAY)
    db.prepare(
      `INSERT INTO zone (id, day, name, color, x, y, w, h, z_order)
       VALUES ('z1', ?, '工作', '#3366FF', 0.1, 0.1, 0.4, 0.5, 0)`,
    ).run(TEST_DAY)

    db.prepare("INSERT INTO zone_preset (id, name, created_at) VALUES ('p1', '学习', 'now')").run()
    db.prepare(
      `INSERT INTO zone_preset_zone (preset_id, z_order, name, color, x, y, w, h)
       VALUES ('p1', 0, '工作', '#3366FF', 0.1, 0.1, 0.4, 0.5)`,
    ).run()
    db.prepare('DELETE FROM zone_preset WHERE id = ?').run('p1')
    expect(db.prepare('SELECT COUNT(*) AS count FROM zone_preset_zone').get()).toEqual({ count: 0 })
  })
})
