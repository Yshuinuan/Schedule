import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { openDatabase, type DatabaseHandle } from '../../../src/main/db/connection'
import {
  currentSchemaVersion,
  loadBundledMigrations,
  runMigrations,
} from '../../../src/main/db/migrate'
import { createTempDatabase } from '../helpers/database'

/**
 * 迁移 0003（series_skip）：
 * - 三级迁移 0001→0002→0003 成功、重复执行幂等；
 * - 0001 是否已有所需结构（series 表 / item.series_id / UNIQUE(series_id, origin_day) /
 *   CHECK(kind='repeat' OR series_id IS NULL)）：有 → 0003 只补 series_skip；
 * - series_skip 的复合主键与 series 外键。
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

function columnNames(handle: DatabaseHandle, table: string): string[] {
  return (
    handle.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>
  ).map((row) => row.name)
}

describe('迁移 0003：series_skip', () => {
  it('十六级迁移成功（schema_migration 17 行）、重复执行幂等、series_skip 就位', async () => {
    const workspace = createWorkspace('schedule-p1-migrate0003-')
    const handle = trackHandle(workspace)

    const first = await runMigrations(handle.db, {
      migrations: loadBundledMigrations(),
      backupDir: workspace.backupDir,
    })
    expect(first.appliedVersions).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18])
    expect(first.currentVersion).toBe(18)
    expect(handle.db.prepare('SELECT version FROM schema_migration ORDER BY version').all()).toEqual(
      [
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
      ],
    )

    const tables = (
      handle.db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
        .all() as Array<{ name: string }>
    ).map((row) => row.name)
    expect(tables).toContain('series_skip')
    expect(tables).toContain('fixed_event')
    expect(tables).toContain('plan_block')
    expect(columnNames(handle, 'series_skip')).toEqual(['series_id', 'origin_day', 'created_at'])

    const backupsAfterFirst = existsSync(workspace.backupDir)
      ? readdirSync(workspace.backupDir).filter((name) => name.endsWith('.db'))
      : []
    const second = await runMigrations(handle.db, {
      migrations: loadBundledMigrations(),
      backupDir: workspace.backupDir,
    })
    expect(second.appliedVersions).toEqual([])
    expect(second.currentVersion).toBe(18)
    expect(currentSchemaVersion(handle.db)).toBe(18)
    expect(
      existsSync(workspace.backupDir)
        ? readdirSync(workspace.backupDir).filter((name) => name.endsWith('.db'))
        : [],
    ).toEqual(backupsAfterFirst)
  })

  it('0001 已具备重复任务所需结构：series 表、item.series_id、UNIQUE(series_id,origin_day)、child 互斥 CHECK', async () => {
    const temp = await createTempDatabase()
    try {
      const { db } = temp

      // series 表列齐全（0001 已建，0003 未重复创建）。
      const seriesColumns = (
        db.prepare('PRAGMA table_info(series)').all() as Array<{ name: string }>
      ).map((row) => row.name)
      expect(seriesColumns).toEqual(
        expect.arrayContaining([
          'id',
          'kind',
          'start_day',
          'until_day',
          'frequency',
          'interval_n',
          'weekdays',
          'template_json',
          'version',
        ]),
      )
      // item.series_id 存在。
      expect(
        (db.prepare('PRAGMA table_info(item)').all() as Array<{ name: string }>).map(
          (row) => row.name,
        ),
      ).toContain('series_id')

      // 先建一条 series，再验证 series_skip 的复合主键与外键。
      db.prepare(
        `INSERT INTO series (id, kind, start_day, frequency, interval_n, weekdays, template_json)
         VALUES ('series-1', 'task', '2026-12-10', 'daily', 1, '[]', '{"title":"x"}')`,
      ).run()

      const insertSkip = (seriesId: string, originDay: string) =>
        db
          .prepare('INSERT INTO series_skip (series_id, origin_day, created_at) VALUES (?, ?, ?)')
          .run(seriesId, originDay, '2026-12-10T02:00:00.000Z')

      insertSkip('series-1', '2026-12-10')
      // 同一 (series_id, origin_day) 重复插入 → 主键拒绝（幂等由 ON CONFLICT 处理）。
      expect(() => insertSkip('series-1', '2026-12-10')).toThrowError(/UNIQUE constraint failed/)
      // 外键：series 不存在 → 拒绝。
      expect(() => insertSkip('missing-series', '2026-12-10')).toThrowError(
        /FOREIGN KEY constraint failed/,
      )
      // origin_day 必须是 YYYY-MM-DD。
      expect(() => insertSkip('series-1', '2026-2-3')).toThrowError(/CHECK constraint failed/)

      // UNIQUE(series_id, origin_day)：同系列同原发生日只能有一个 repeat 实例。
      db.prepare(
        "INSERT INTO item (id, kind, origin_day, series_id) VALUES ('repeat-1', 'repeat', '2026-12-10', 'series-1')",
      ).run()
      expect(() =>
        db
          .prepare(
            "INSERT INTO item (id, kind, origin_day, series_id) VALUES ('repeat-2', 'repeat', '2026-12-10', 'series-1')",
          )
          .run(),
      ).toThrowError(/UNIQUE constraint failed/)
      // CHECK(kind='repeat' OR series_id IS NULL)：普通任务不能挂 series。
      expect(() =>
        db
          .prepare(
            "INSERT INTO item (id, kind, origin_day, series_id) VALUES ('task-1', 'task', '2026-12-10', 'series-1')",
          )
          .run(),
      ).toThrowError(/CHECK constraint failed/)
    } finally {
      temp.cleanup()
    }
  })
})
