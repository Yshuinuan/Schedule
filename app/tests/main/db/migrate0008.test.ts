import { afterEach, describe, expect, it } from 'vitest'

import { createTempDatabase, TEST_DAY } from '../helpers/database'

/**
 * 迁移 0008（asset / resource / item_resource）：十六级迁移成功 + 三张表 CHECK/外键/唯一约束。
 * 不改 0001–0007 表结构。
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

describe('迁移 0008：资源库三张表', () => {
  it('十六级迁移成功：schema_migration 十五行、asset/resource/item_resource 与两个索引就位', async () => {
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
    expect(columnNames('asset')).toEqual([
      'id',
      'sha256',
      'storage_key',
      'size_bytes',
      'media_type',
      'created_at',
    ])
    expect(columnNames('resource')).toEqual([
      'id',
      'kind',
      'name',
      'asset_id',
      'canonical_url',
      'doc_id',
      'created_at',
    ])
    expect(columnNames('item_resource')).toEqual(['item_id', 'resource_id'])

    const indexes = (
      db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%'")
        .all() as Array<{ name: string }>
    ).map((row) => row.name)
    expect(indexes).toEqual(
      expect.arrayContaining(['idx_resource_kind', 'idx_item_resource_resource']),
    )
  })

  it('resource 的三个 CHECK 保证「按 kind 取字段」在库里也成立', async () => {
    const temp = await openMigrated()
    const { db } = temp

    db.prepare(
      "INSERT INTO asset (id, sha256, storage_key, size_bytes, created_at) VALUES ('asset-1', 'sha-1', 'sha-1.pdf', 10, '2026-12-10T02:00:00.000Z')",
    ).run()
    db.prepare(
      "INSERT INTO document (id, home_day, title) VALUES ('doc-1', '2026-12-10', '文档')",
    ).run()

    const insertResource = (params: {
      id: string
      kind: string
      assetId?: string | null
      canonicalUrl?: string | null
      docId?: string | null
    }) =>
      db
        .prepare(
          `INSERT INTO resource (id, kind, name, asset_id, canonical_url, doc_id, created_at)
           VALUES (@id, @kind, '资源', @assetId, @canonicalUrl, @docId, '2026-12-10T02:00:00.000Z')`,
        )
        .run({
          id: params.id,
          kind: params.kind,
          assetId: params.assetId ?? null,
          canonicalUrl: params.canonicalUrl ?? null,
          docId: params.docId ?? null,
        })

    // 合法三类。
    expect(() => insertResource({ id: 'file-1', kind: 'file', assetId: 'asset-1' })).not.toThrow()
    expect(() =>
      insertResource({ id: 'url-1', kind: 'url', canonicalUrl: 'https://example.com/' }),
    ).not.toThrow()
    expect(() => insertResource({ id: 'md-1', kind: 'markdown', docId: 'doc-1' })).not.toThrow()

    // file 缺 asset_id → 拒；url 缺 canonical_url → 拒；markdown 缺 doc_id → 拒。
    expect(() => insertResource({ id: 'bad-file', kind: 'file' })).toThrowError(
      /CHECK constraint failed/,
    )
    expect(() => insertResource({ id: 'bad-url', kind: 'url' })).toThrowError(
      /CHECK constraint failed/,
    )
    expect(() => insertResource({ id: 'bad-md', kind: 'markdown' })).toThrowError(
      /CHECK constraint failed/,
    )
    // kind 非法 → 拒。
    expect(() => insertResource({ id: 'bad-kind', kind: 'video' })).toThrowError(
      /CHECK constraint failed/,
    )

    // 外键：asset_id / doc_id / item_resource 两侧非法都被拒。
    expect(() =>
      insertResource({ id: 'bad-asset-fk', kind: 'file', assetId: 'missing-asset' }),
    ).toThrowError(/FOREIGN KEY constraint failed/)
    expect(() =>
      insertResource({ id: 'bad-doc-fk', kind: 'markdown', docId: 'missing-doc' }),
    ).toThrowError(/FOREIGN KEY constraint failed/)
    expect(() =>
      db
        .prepare("INSERT INTO item_resource (item_id, resource_id) VALUES ('missing-item', 'file-1')")
        .run(),
    ).toThrowError(/FOREIGN KEY constraint failed/)
    expect(() =>
      db
        .prepare("INSERT INTO item_resource (item_id, resource_id) VALUES ('missing-item', 'missing-resource')")
        .run(),
    ).toThrowError(/FOREIGN KEY constraint failed/)
  })

  it('asset 的 sha256 与 storage_key 唯一；可插入真实 item 后建立关联', async () => {
    const temp = await openMigrated()
    const { db } = temp
    db.prepare(
      "INSERT INTO item (id, kind, title, origin_day) VALUES ('item-r', 'task', '任务', ?)",
    ).run(TEST_DAY)
    db.prepare(
      "INSERT INTO asset (id, sha256, storage_key, size_bytes, created_at) VALUES ('asset-1', 'sha-x', 'sha-x.txt', 3, 'now')",
    ).run()
    db.prepare(
      "INSERT INTO resource (id, kind, name, asset_id, created_at) VALUES ('res-1', 'file', '资源', 'asset-1', 'now')",
    ).run()

    expect(() =>
      db
        .prepare(
          "INSERT INTO asset (id, sha256, storage_key, size_bytes, created_at) VALUES ('asset-2', 'sha-x', 'other.txt', 3, 'now')",
        )
        .run(),
    ).toThrowError(/UNIQUE constraint failed/)
    expect(() =>
      db
        .prepare(
          "INSERT INTO asset (id, sha256, storage_key, size_bytes, created_at) VALUES ('asset-3', 'sha-y', 'sha-x.txt', 3, 'now')",
        )
        .run(),
    ).toThrowError(/UNIQUE constraint failed/)

    expect(() =>
      db.prepare("INSERT INTO item_resource (item_id, resource_id) VALUES ('item-r', 'res-1')").run(),
    ).not.toThrow()
  })
})
