import { afterEach, describe, expect, it } from 'vitest'

import { createTempDatabase, TEST_DAY } from '../helpers/database'

/**
 * 迁移 0012（event_note）：十六级迁移、关联表主键/唯一索引/外键就位。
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

describe('迁移 0012：日程联建便签', () => {
  it('十六级迁移成功；event_note 主键 (event_id,item_id)、item_id 唯一索引', async () => {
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
      db.prepare('PRAGMA table_info(event_note)').all() as Array<{ name: string; pk: number }>
    )
    expect(columns.map((row) => row.name)).toEqual(['event_id', 'item_id', 'created_at'])
    expect(columns.filter((row) => row.pk > 0).map((row) => row.name).sort()).toEqual([
      'event_id',
      'item_id',
    ])

    const indexes = (
      db.prepare('PRAGMA index_list(event_note)').all() as Array<{
        name: string
        unique: number
        origin: string
      }>
    )
    const uniqueItemIndex = indexes.find((index) => index.name === 'ux_event_note_item_id')
    expect(uniqueItemIndex?.unique).toBe(1)

    const foreignKeys = (
      db.prepare('PRAGMA foreign_key_list(event_note)').all() as Array<{
        table: string
        from: string
        to: string
        on_delete: string
      }>
    )
    expect(foreignKeys).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          table: 'fixed_event',
          from: 'event_id',
          to: 'id',
          on_delete: 'CASCADE',
        }),
        expect.objectContaining({ table: 'item', from: 'item_id', to: 'id' }),
      ]),
    )
  })

  it('外键生效：必须引用存在的日程与事项；同一便签只能挂一个日程', async () => {
    const temp = await openMigrated()
    const { db } = temp

    db.prepare(
      "INSERT INTO item (id, kind, title, origin_day) VALUES ('item-a', 'plain', '便签A', ?)",
    ).run(TEST_DAY)
    db.prepare(
      "INSERT INTO fixed_event (id, origin_day, event_day, title, all_day) VALUES ('ev-1', ?, ?, '日程一', 1)",
    ).run(TEST_DAY, TEST_DAY)
    db.prepare(
      "INSERT INTO fixed_event (id, origin_day, event_day, title, all_day) VALUES ('ev-2', ?, ?, '日程二', 1)",
    ).run(TEST_DAY, TEST_DAY)

    expect(() =>
      db
        .prepare('INSERT INTO event_note (event_id, item_id, created_at) VALUES (?, ?, ?)')
        .run('ev-1', 'missing-item', 'now'),
    ).toThrowError(/FOREIGN KEY constraint failed/)
    expect(() =>
      db
        .prepare('INSERT INTO event_note (event_id, item_id, created_at) VALUES (?, ?, ?)')
        .run('missing-event', 'item-a', 'now'),
    ).toThrowError(/FOREIGN KEY constraint failed/)

    db.prepare('INSERT INTO event_note (event_id, item_id, created_at) VALUES (?, ?, ?)').run(
      'ev-1',
      'item-a',
      'now',
    )
    // item_id 唯一：一个便签只能挂一个日程。
    expect(() =>
      db
        .prepare('INSERT INTO event_note (event_id, item_id, created_at) VALUES (?, ?, ?)')
        .run('ev-2', 'item-a', 'now'),
    ).toThrowError(/UNIQUE constraint failed/)
  })
})
