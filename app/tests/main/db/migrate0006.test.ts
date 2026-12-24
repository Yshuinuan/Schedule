import { afterEach, describe, expect, it } from 'vitest'

import { createTempDatabase } from '../helpers/database'

/**
 * 迁移 0006（fixed_event 重复日程索引）：十六级迁移成功 + 唯一索引幂等约束生效。
 * 不改 0001–0005 表结构，只加 `(series_id, origin_day)` 部分唯一索引与 series_id 普通索引。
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

describe('迁移 0006：fixed_event 重复日程索引', () => {
  it('十六级迁移成功、两个新索引就位（唯一索引为部分索引）', async () => {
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

    const indexes = db.prepare('PRAGMA index_list(fixed_event)').all() as Array<{
      readonly name: string
      readonly unique: number
      readonly partial: number
    }>
    const seriesOrigin = indexes.find((row) => row.name === 'idx_fixed_event_series_origin')
    expect(seriesOrigin).toMatchObject({ unique: 1, partial: 1 })
    const seriesIndex = indexes.find((row) => row.name === 'idx_fixed_event_series')
    expect(seriesIndex).toMatchObject({ unique: 0, partial: 0 })
  })

  it('同 (series_id, origin_day) 重复插入被拒；单次日程（series_id=NULL）不受唯一索引约束', async () => {
    const temp = await openMigrated()
    const { db } = temp
    db.prepare(
      "INSERT INTO series (id, kind, start_day, frequency, template_json) VALUES ('series-1', 'event', '2026-12-10', 'daily', '{}')",
    ).run()

    const insertEvent = (id: string, seriesId: string | null, originDay: string) =>
      db
        .prepare(
          `INSERT INTO fixed_event
             (id, series_id, origin_day, title, event_day, all_day)
           VALUES (?, ?, ?, '日程', ?, 1)`,
        )
        .run(id, seriesId, originDay, originDay)

    expect(() => insertEvent('evt-1', 'series-1', '2026-12-10')).not.toThrow()
    // 同 series 同 origin_day 的第二条被唯一索引拒绝（物化幂等的数据库底线）。
    expect(() => insertEvent('evt-2', 'series-1', '2026-12-10')).toThrowError(
      /UNIQUE constraint failed/,
    )
    // 同 series 不同 origin_day 可插入。
    expect(() => insertEvent('evt-3', 'series-1', '2026-12-11')).not.toThrow()
    // 单次日程（series_id NULL）同一天可以有多条（部分索引不覆盖 NULL）。
    expect(() => insertEvent('single-1', null, '2026-12-10')).not.toThrow()
    expect(() => insertEvent('single-2', null, '2026-12-10')).not.toThrow()
  })
})
