import { afterEach, describe, expect, it } from 'vitest'

import { createTempDatabase } from '../helpers/database'

/**
 * 迁移 0009（resource_search FTS5 / index_state / file_gc）：
 * 十六级迁移成功、FTS5 可用、三张表就位、FTS MATCH 可查。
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

describe('迁移 0009：资源检索与副本回收', () => {
  it('十六级迁移成功：schema_migration 十五行、resource_search/index_state/file_gc 就位、FTS5 可用', async () => {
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

    const compileOptions = (
      db.prepare('PRAGMA compile_options').all() as Array<{ compile_options: string }>
    ).map((row) => row.compile_options)
    expect(compileOptions).toContain('ENABLE_FTS5')

    const tables = (
      db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
        .all() as Array<{ name: string }>
    ).map((row) => row.name)
    expect(tables).toEqual(
      expect.arrayContaining(['resource_search', 'index_state', 'file_gc']),
    )
    // FTS5 虚表的 shadow 表存在（说明是真实虚表而非普通表）。
    expect(tables).toEqual(expect.arrayContaining(['resource_search_data', 'resource_search_idx']))

    const columns = (table: string) =>
      (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map(
        (row) => row.name,
      )
    expect(columns('index_state')).toEqual(['resource_id', 'indexed_at', 'source_fingerprint'])
    expect(columns('file_gc')).toEqual(['storage_key', 'queued_at', 'last_error'])
  })

  it('resource_search 是可查询的 FTS5 虚表（unicode61 按空格词切；中文需应用层二元词）', async () => {
    const temp = await openMigrated()
    const { db } = temp

    db.prepare(
      "INSERT INTO resource_search (resource_id, name_norm, content) VALUES ('r-1', '复习 资料', '期 期末 末复 复习 习计 计划')",
    ).run()
    const matched = db
      .prepare("SELECT resource_id FROM resource_search WHERE resource_search MATCH '复习'")
      .all() as Array<{ readonly resource_id: string }>
    expect(matched.map((row) => row.resource_id)).toEqual(['r-1'])
    // 整串中文若未切二元词则搜不到（unicode61 把整段当一个 token）——证明应用层切词是必须的。
    db.prepare(
      "INSERT INTO resource_search (resource_id, name_norm, content) VALUES ('r-2', '', '期末复习')",
    ).run()
    const wholeWord = db
      .prepare("SELECT resource_id FROM resource_search WHERE resource_search MATCH '复习'")
      .all() as Array<{ readonly resource_id: string }>
    expect(wholeWord.map((row) => row.resource_id)).toEqual(['r-1'])
  })
})
