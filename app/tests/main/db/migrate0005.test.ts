import { afterEach, describe, expect, it } from 'vitest'

import { createTempDatabase } from '../helpers/database'

/**
 * 迁移 0005（plan_block）：十六级迁移成功 + 区间/外键约束生效。
 * 0001–0004 未在此重复建表（由 checksum/其它迁移测试覆盖）。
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

describe('迁移 0005：plan_block', () => {
  it('十六级迁移成功：schema_migration 十五行、plan_block 表与两个索引就位', async () => {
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
      db.prepare('PRAGMA table_info(plan_block)').all() as Array<{ name: string }>
    ).map((row) => row.name)
    expect(columns).toEqual(['id', 'item_id', 'start_local', 'end_local', 'version'])

    const indexes = (
      db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%'")
        .all() as Array<{ name: string }>
    ).map((row) => row.name)
    expect(indexes).toEqual(
      expect.arrayContaining(['idx_plan_block_start_end', 'idx_plan_block_item']),
    )
  })

  it('CHECK：end_local <= start_local 被拒；item_id 外键非法被拒；合法跨午夜可插入', async () => {
    const temp = await openMigrated()
    const { db } = temp
    db.prepare(
      "INSERT INTO item (id, kind, title, origin_day) VALUES ('task-block', 'task', '可排期任务', '2026-12-10')",
    ).run()

    const insert = (params: {
      id: string
      startLocal: string
      endLocal: string
      itemId?: string
    }) =>
      db
        .prepare(
          `INSERT INTO plan_block (id, item_id, start_local, end_local)
           VALUES (@id, @itemId, @startLocal, @endLocal)`,
        )
        .run({
          id: params.id,
          itemId: params.itemId ?? 'task-block',
          startLocal: params.startLocal,
          endLocal: params.endLocal,
        })

    // 合法：同日段 + 跨午夜段。
    expect(() =>
      insert({ id: 'ok-day', startLocal: '2026-12-10T09:00', endLocal: '2026-12-10T10:00' }),
    ).not.toThrow()
    expect(() =>
      insert({ id: 'ok-midnight', startLocal: '2026-12-10T22:00', endLocal: '2026-12-11T01:00' }),
    ).not.toThrow()

    // end <= start → 拒绝。
    expect(() =>
      insert({ id: 'bad-equal', startLocal: '2026-12-10T10:00', endLocal: '2026-12-10T10:00' }),
    ).toThrowError(/CHECK constraint failed/)
    expect(() =>
      insert({ id: 'bad-reverse', startLocal: '2026-12-10T11:00', endLocal: '2026-12-10T10:00' }),
    ).toThrowError(/CHECK constraint failed/)

    // item_id 外键非法 → 拒绝。
    expect(() =>
      insert({
        id: 'bad-item',
        itemId: 'missing-item',
        startLocal: '2026-12-10T09:00',
        endLocal: '2026-12-10T10:00',
      }),
    ).toThrowError(/FOREIGN KEY constraint failed/)

    // 默认 version=1。
    expect(
      db.prepare('SELECT version FROM plan_block WHERE id = ?').get('ok-day'),
    ).toEqual({ version: 1 })
  })
})
