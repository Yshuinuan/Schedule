import { afterEach, describe, expect, it } from 'vitest'

import { createTempDatabase } from '../helpers/database'

/**
 * 迁移 0014（decor_version / decor_entry）：十六级迁移、版本日唯一、条目级联与 CHECK。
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

describe('迁移 0014：装饰版本', () => {
  it('十六级迁移成功；decor_version/decor_entry、唯一版本日、索引与级联就位', async () => {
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

    const versionColumns = (
      db.prepare('PRAGMA table_info(decor_version)').all() as Array<{ name: string }>
    ).map((row) => row.name)
    expect(versionColumns).toEqual(['id', 'effective_day', 'created_at'])
    const versionIndexes = (
      db.prepare('PRAGMA index_list(decor_version)').all() as Array<{ unique: number }>
    )
    expect(versionIndexes.some((index) => index.unique === 1)).toBe(true)

    const entryColumns = (
      db.prepare('PRAGMA table_info(decor_entry)').all() as Array<{ name: string }>
    ).map((row) => row.name)
    expect(entryColumns).toEqual([
      'version_id',
      'decor_id',
      'asset_id',
      'x',
      'y',
      'w',
      'h',
      'z_order',
    ])
    expect(
      (db.prepare('PRAGMA index_list(decor_entry)').all() as Array<{ name: string }>).map(
        (row) => row.name,
      ),
    ).toContain('idx_decor_entry_version_z_order')
    const foreignKeys = (
      db.prepare('PRAGMA foreign_key_list(decor_entry)').all() as Array<{
        table: string
        on_delete: string
      }>
    )
    expect(
      foreignKeys.some((fk) => fk.table === 'decor_version' && fk.on_delete === 'CASCADE'),
    ).toBe(true)
    expect(foreignKeys.some((fk) => fk.table === 'asset')).toBe(true)
  })

  it('版本日唯一；条目外键引用 asset；删版本级联删条目；坐标 CHECK 生效', async () => {
    const temp = await openMigrated()
    const { db } = temp

    db.prepare(
      "INSERT INTO asset (id, sha256, storage_key, size_bytes, media_type, created_at) VALUES ('a1', 'x', 'k.png', 1, 'image/png', 'now')",
    ).run()
    db.prepare("INSERT INTO decor_version (id, effective_day, created_at) VALUES ('v1', '2026-12-10', 'now')").run()
    expect(() =>
      db
        .prepare("INSERT INTO decor_version (id, effective_day, created_at) VALUES ('v2', '2026-12-10', 'now')")
        .run(),
    ).toThrowError(/UNIQUE constraint failed/)

    expect(() =>
      db
        .prepare(
          `INSERT INTO decor_entry (version_id, decor_id, asset_id, x, y, w, h, z_order)
           VALUES ('v1', 'd1', 'missing-asset', 0.1, 0.1, 0.2, 0.2, 0)`,
        )
        .run(),
    ).toThrowError(/FOREIGN KEY constraint failed/)

    expect(() =>
      db
        .prepare(
          `INSERT INTO decor_entry (version_id, decor_id, asset_id, x, y, w, h, z_order)
           VALUES ('v1', 'd1', 'a1', 1.1, 0.1, 0.2, 0.2, 0)`,
        )
        .run(),
    ).toThrowError(/CHECK constraint failed/)

    db.prepare(
      `INSERT INTO decor_entry (version_id, decor_id, asset_id, x, y, w, h, z_order)
       VALUES ('v1', 'd1', 'a1', 0.1, 0.1, 0.2, 0.2, 0)`,
    ).run()
    db.prepare("DELETE FROM decor_version WHERE id = 'v1'").run()
    expect(db.prepare('SELECT COUNT(*) AS count FROM decor_entry').get()).toEqual({ count: 0 })
    // 删装饰版本/条目不动 asset。
    expect(db.prepare('SELECT COUNT(*) AS count FROM asset').get()).toEqual({ count: 1 })
  })
})
