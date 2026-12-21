import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import Database from 'better-sqlite3'
import { afterEach, describe, expect, it } from 'vitest'

import { openDatabase, type DatabaseHandle } from '../../../src/main/db/connection'
import {
  checksumOf,
  currentSchemaVersion,
  loadBundledMigrations,
  MigrationError,
  runMigrations,
  type Migration,
} from '../../../src/main/db/migrate'

/**
 * 编号迁移：空库成功、幂等、FTS5、外键、checksum/版本拒绝、失败回滚与备份可读。
 * 每个用例在系统临时目录建真实 SQLite 库。
 */

const cleanupTasks: Array<() => void> = []

afterEach(() => {
  while (cleanupTasks.length > 0) cleanupTasks.pop()?.()
})

interface Workspace {
  readonly root: string
  readonly databaseFile: string
  readonly backupDir: string
}

function createWorkspace(prefix: string): Workspace {
  const root = mkdtempSync(join(tmpdir(), prefix))
  cleanupTasks.push(() => rmSync(root, { recursive: true, force: true }))
  return {
    root,
    databaseFile: join(root, 'db', 'app.db'),
    backupDir: join(root, 'db', 'backups'),
  }
}

function trackHandle(workspace: Workspace): DatabaseHandle {
  const handle = openDatabase(workspace.databaseFile)
  cleanupTasks.push(() => handle.close())
  return handle
}

function backupFiles(backupDir: string): string[] {
  if (!existsSync(backupDir)) return []
  return readdirSync(backupDir)
    .filter((name) => name.endsWith('.db'))
    .sort()
}

function readTableNames(db: Database.Database): string[] {
  return (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{
    name: string
  }>).map((row) => row.name)
}

function appendMigration(sql: string): Migration {
  return {
    version: 16,
    name: 'injected_failure',
    sql,
    source: 'tests/fixtures/0016_injected_failure.sql',
  }
}

describe('空库迁移', () => {
  it('迁移成功：0001→…→0015 十五级、schema_migration 恰 15 行、checksum 为 sha256、备份已生成且可打开', async () => {
    const workspace = createWorkspace('schedule-p1-migrate-')
    const handle = trackHandle(workspace)

    const result = await runMigrations(handle.db, {
      migrations: loadBundledMigrations(),
      backupDir: workspace.backupDir,
    })

    expect(result.previousVersion).toBe(0)
    expect(result.currentVersion).toBe(15)
    expect(result.appliedVersions).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15])
    expect(currentSchemaVersion(handle.db)).toBe(15)

    const rows = handle.db
      .prepare('SELECT version, checksum, applied_at FROM schema_migration ORDER BY version')
      .all() as Array<{ version: number; checksum: string; applied_at: string }>
    expect(rows).toHaveLength(15)
    expect(rows.map((row) => row.version)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15])
    for (const row of rows) {
      expect(row.checksum).toMatch(/^sha256:[0-9a-f]{64}$/)
      expect(Number.isNaN(Date.parse(row.applied_at))).toBe(false)
    }

    // 0002–0014 的表与索引已就位。
    expect(readTableNames(handle.db)).toEqual(
      expect.arrayContaining([
        'task_change',
        'work_log',
        'series_skip',
        'fixed_event',
        'plan_block',
        'document',
        'document_revision',
        'asset',
        'resource',
        'item_resource',
        'resource_search',
        'index_state',
        'file_gc',
        'timer_daily_focus',
        'app_settings',
        'ai_message',
        'ai_plan',
        'ai_step',
        'ai_step_op',
        'memory',
        'memory_candidate',
        'daily_brief',
        'event_note',
        'zone',
        'zone_preset',
        'zone_preset_zone',
        'decor_version',
        'decor_entry',
      ]),
    )
    const indexNames = (
      handle.db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%'")
        .all() as Array<{ name: string }>
    ).map((row) => row.name)
    expect(indexNames).toEqual(
      expect.arrayContaining([
        'idx_task_change_item_day_seq',
        'idx_work_log_item_day',
        'idx_fixed_event_event_day',
        'idx_fixed_event_start_end',
        'idx_plan_block_start_end',
        'idx_plan_block_item',
        'idx_fixed_event_series_origin',
        'idx_fixed_event_series',
        'idx_board_card_board_day_z_order',
        'idx_board_card_day_doc',
        'idx_board_card_doc',
        'idx_resource_kind',
        'idx_item_resource_resource',
      ]),
    )

    // 迁移前备份：SQLite backup API 产物，可独立打开；当时只有迁移引擎引导出的
    // schema_migration 空表，没有任何业务表（0001–0011 尚未执行）。
    expect(result.backupPath).not.toBeNull()
    const backupPath = result.backupPath as string
    expect(backupPath).toContain(workspace.backupDir)
    expect(backupPath.endsWith('.db')).toBe(true)
    expect(existsSync(backupPath)).toBe(true)
    const backup = new Database(backupPath, { readonly: true })
    try {
      expect(readTableNames(backup)).toEqual(['schema_migration'])
      expect(
        backup.prepare('SELECT COUNT(*) AS count FROM schema_migration').get(),
      ).toEqual({ count: 0 })
    } finally {
      backup.close()
    }
  })

  it('重复执行迁移幂等：不再应用、不再备份、登记仍为 15 行', async () => {
    const workspace = createWorkspace('schedule-p1-migrate-')
    const handle = trackHandle(workspace)

    const first = await runMigrations(handle.db, {
      migrations: loadBundledMigrations(),
      backupDir: workspace.backupDir,
    })
    const backupsAfterFirst = backupFiles(workspace.backupDir)
    expect(first.appliedVersions).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15])

    const second = await runMigrations(handle.db, {
      migrations: loadBundledMigrations(),
      backupDir: workspace.backupDir,
    })

    expect(second.appliedVersions).toEqual([])
    expect(second.backupPath).toBeNull()
    expect(second.currentVersion).toBe(15)
    expect(backupFiles(workspace.backupDir)).toEqual(backupsAfterFirst)
    expect(
      handle.db.prepare('SELECT COUNT(*) AS count FROM schema_migration').get(),
    ).toEqual({ count: 15 })
  })

  it('迁移后可建 FTS5 虚拟表（阶段 0 搜索能力探针）', async () => {
    const workspace = createWorkspace('schedule-p1-migrate-')
    const handle = trackHandle(workspace)
    await runMigrations(handle.db, {
      migrations: loadBundledMigrations(),
      backupDir: workspace.backupDir,
    })

    handle.db.exec(`
      CREATE VIRTUAL TABLE board_search_probe USING fts5(content);
      INSERT INTO board_search_probe (content) VALUES ('复习 第三章 坐标变换');
    `)
    const hits = handle.db
      .prepare("SELECT content FROM board_search_probe WHERE board_search_probe MATCH '坐标变换'")
      .all() as Array<{ content: string }>
    expect(hits).toHaveLength(1)
  })
})

describe('外键与事务', () => {
  it('foreign_keys 生效：board_card.board_day 指向不存在的 board 被拒', async () => {
    const workspace = createWorkspace('schedule-p1-fk-')
    const handle = trackHandle(workspace)
    await runMigrations(handle.db, {
      migrations: loadBundledMigrations(),
      backupDir: workspace.backupDir,
    })
    const { db } = handle

    expect(db.pragma('foreign_keys', { simple: true })).toBe(1)
    db.prepare('INSERT INTO board (day, created_at) VALUES (?, ?)').run(
      '2026-12-10',
      '2026-12-10T02:00:00.000Z',
    )
    db.prepare(
      "INSERT INTO item (id, kind, body_md, origin_day) VALUES ('item-1', 'plain', '正文', '2026-12-10')",
    ).run()

    expect(() =>
      db
        .prepare(
          `INSERT INTO board_card (id, board_day, item_id, x, y, w, h, z_order)
           VALUES ('card-1', '2026-12-11', 'item-1', 0, 0, 0.2, 0.2, 0)`,
        )
        .run(),
    ).toThrowError(/FOREIGN KEY constraint failed/)

    // 合法 board_day 可以插入，说明失败只来自外键而不是其它约束。
    expect(() =>
      db
        .prepare(
          `INSERT INTO board_card (id, board_day, item_id, x, y, w, h, z_order)
           VALUES ('card-2', '2026-12-10', 'item-1', 0, 0, 0.2, 0.2, 0)`,
        )
        .run(),
    ).not.toThrow()
  })

  it('事务回滚后已提交数据不变、未提交数据不存在', async () => {
    const workspace = createWorkspace('schedule-p1-tx-')
    const handle = trackHandle(workspace)
    await runMigrations(handle.db, {
      migrations: loadBundledMigrations(),
      backupDir: workspace.backupDir,
    })
    const { db } = handle

    db.prepare(
      "INSERT INTO item (id, kind, body_md, origin_day) VALUES ('item-keep', 'plain', '保留', '2026-12-10')",
    ).run()

    db.exec('BEGIN IMMEDIATE')
    db.prepare(
      "INSERT INTO item (id, kind, body_md, origin_day) VALUES ('item-temp', 'plain', '临时', '2026-12-10')",
    ).run()
    db.exec('ROLLBACK')

    expect(db.prepare('SELECT COUNT(*) AS count FROM item').get()).toEqual({ count: 1 })
    expect(db.prepare('SELECT 1 FROM item WHERE id = ?').get('item-temp')).toBeUndefined()
  })
})

describe('版本守护', () => {
  it('已登记迁移 checksum 变化时拒绝启动，且不生成备份、不改登记表', async () => {
    const workspace = createWorkspace('schedule-p1-guard-')
    const handle = trackHandle(workspace)
    await runMigrations(handle.db, {
      migrations: loadBundledMigrations(),
      backupDir: workspace.backupDir,
    })
    const backupsBefore = backupFiles(workspace.backupDir)

    const [
      real,
      realTwo,
      realThree,
      realFour,
      realFive,
      realSix,
      realSeven,
      realEight,
      realNine,
      realTen,
      realEleven,
      realTwelve,
      realThirteen,
      realFourteen,
      realFifteen,
    ] = loadBundledMigrations()
    const tampered: Migration = { ...real, sql: `${real.sql}\n-- 已交付迁移被改动\n` }

    await expect(
      runMigrations(handle.db, {
        migrations: [
          tampered,
          realTwo,
          realThree,
          realFour,
          realFive,
          realSix,
          realSeven,
          realEight,
          realNine,
          realTen,
          realEleven,
          realTwelve,
          realThirteen,
          realFourteen,
          realFifteen,
        ],
        backupDir: workspace.backupDir,
      }),
    ).rejects.toMatchObject({
      name: 'MigrationError',
      code: 'CHECKSUM_MISMATCH',
      version: 1,
    })

    expect(handle.db.prepare('SELECT COUNT(*) AS count FROM schema_migration').get()).toEqual({
      count: 15,
    })
    expect(backupFiles(workspace.backupDir)).toEqual(backupsBefore)
  })

  it('数据库版本高于程序时拒绝启动', async () => {
    const workspace = createWorkspace('schedule-p1-guard-')
    const handle = trackHandle(workspace)
    await runMigrations(handle.db, {
      migrations: loadBundledMigrations(),
      backupDir: workspace.backupDir,
    })

    handle.db
      .prepare('INSERT INTO schema_migration (version, checksum, applied_at) VALUES (?, ?, ?)')
      .run(16, 'sha256:future', '2026-12-10T02:00:00.000Z')

    await expect(
      runMigrations(handle.db, {
        migrations: loadBundledMigrations(),
        backupDir: workspace.backupDir,
      }),
    ).rejects.toMatchObject({ name: 'MigrationError', code: 'DB_NEWER_THAN_APP', version: 16 })
  })

  it('已登记版本在当前程序没有对应迁移文件时拒绝启动', async () => {
    const workspace = createWorkspace('schedule-p1-guard-')
    const handle = trackHandle(workspace)
    await runMigrations(handle.db, {
      migrations: loadBundledMigrations(),
      backupDir: workspace.backupDir,
    })

    const [
      realOne,
      realTwo,
      realThree,
      realFour,
      realFive,
      realSix,
      realSeven,
      realEight,
      realNine,
      realTen,
      realEleven,
      realTwelve,
      realThirteen,
    ] = loadBundledMigrations()
    const fakeFifteen: Migration = {
      version: 16,
      name: 'future_fifteen',
      sql: 'CREATE TABLE future_fifteen (id TEXT);',
      source: 'migrations/0016_future_fifteen.sql',
    }

    // 程序“升级”到只有 0001–0013 + 未来 0015、丢了已登记的 0014：拒绝启动。
    const error = await runMigrations(handle.db, {
      migrations: [
        realOne,
        realTwo,
        realThree,
        realFour,
        realFive,
        realSix,
        realSeven,
        realEight,
        realNine,
        realTen,
        realEleven,
        realTwelve,
        realThirteen,
        fakeFifteen,
      ],
      backupDir: workspace.backupDir,
    }).catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(MigrationError)
    expect((error as MigrationError).code).toBe('MIGRATION_RECORD_MISSING')
    expect((error as MigrationError).version).toBe(14)
  })
})

describe('迁移失败可恢复', () => {
  it('注入失败迁移：事务回滚、无部分登记、迁移前备份含原数据且可打开', async () => {
    const workspace = createWorkspace('schedule-p1-recover-')
    const handle = trackHandle(workspace)
    const { db } = handle

    // 第一次：空库迁移成功，备份 1（空库快照）。
    await runMigrations(db, {
      migrations: loadBundledMigrations(),
      backupDir: workspace.backupDir,
      now: () => new Date(2026, 11, 10, 9, 0, 0),
    })

    // 写入「原数据」，稍后要证明失败迁移前后的数据仍可读出。
    db.prepare(
      "INSERT INTO item (id, kind, body_md, origin_day) VALUES ('item-a', 'plain', '迁移前原数据', '2026-12-10')",
    ).run()

    // 第二次：程序新增了一个必然失败的迁移（测试内构造 v16，模拟后续迁移写坏）。
    const failing = appendMigration(`
      CREATE TABLE injected_probe (id TEXT NOT NULL);
      INSERT INTO table_that_does_not_exist (id) VALUES ('boom');
    `)

    const error = await runMigrations(db, {
      migrations: [...loadBundledMigrations(), failing],
      backupDir: workspace.backupDir,
      now: () => new Date(2026, 11, 10, 9, 1, 0),
    }).catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(MigrationError)
    expect((error as MigrationError).code).toBe('APPLY_FAILED')
    expect((error as MigrationError).version).toBe(16)
    expect((error as MigrationError).message).toContain('已回滚')

    // 回滚证据：登记表仍只有 v1–v14；失败迁移的 DDL 没有残留；原数据可读。
    expect(db.prepare('SELECT COUNT(*) AS count FROM schema_migration').get()).toEqual({ count: 15 })
    expect(currentSchemaVersion(db)).toBe(15)
    expect(readTableNames(db)).not.toContain('injected_probe')
    expect(db.prepare('SELECT body_md FROM item WHERE id = ?').get('item-a')).toEqual({
      body_md: '迁移前原数据',
    })

    // 备份证据：两次迁移前各一份；失败那次（第二份）含 item-a，可独立打开读取。
    const backups = backupFiles(workspace.backupDir)
    expect(backups).toHaveLength(2)
    const preFailureBackup = join(workspace.backupDir, backups[1])
    const backupDb = new Database(preFailureBackup, { readonly: true })
    try {
      expect(backupDb.prepare('SELECT body_md FROM item WHERE id = ?').get('item-a')).toEqual({
        body_md: '迁移前原数据',
      })
    } finally {
      backupDb.close()
    }

    // 第一份备份是空库快照，不含业务数据（证明备份时序在迁移前）。
    const firstBackup = new Database(join(workspace.backupDir, backups[0]), { readonly: true })
    try {
      expect(readTableNames(firstBackup)).not.toContain('item')
    } finally {
      firstBackup.close()
    }
  })

  it('checksum 基于源文本：同一迁移文本重复计算稳定，CRLF 归一化不改变结果', () => {
    const sql = 'CREATE TABLE t (id TEXT);\n'
    expect(checksumOf(sql)).toBe(checksumOf(sql.replace(/\n/g, '\r\n')))
    expect(checksumOf(sql)).not.toBe(checksumOf(`${sql}-- changed\n`))
  })
})
