import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { openDatabase, type DatabaseHandle } from '../../../src/main/db/connection'
import {
  currentSchemaVersion,
  loadBundledMigrations,
  MigrationError,
  runMigrations,
  type Migration,
} from '../../../src/main/db/migrate'
import { createTempDatabase } from '../helpers/database'

/**
 * 迁移 0002（task_change / work_log）：两级连续迁移、约束与失败回滚恢复。
 * 所有库都在系统临时目录，测试后删除。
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

function backupCount(backupDir: string): number {
  if (!existsSync(backupDir)) return 0
  return readdirSync(backupDir).filter((name) => name.endsWith('.db')).length
}

function tableNames(handle: DatabaseHandle): string[] {
  return (
    handle.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{
      name: string
    }>
  ).map((row) => row.name)
}

describe('迁移 0002：task_change 与 work_log', () => {
  it('0001 成功后注入写坏的 0002：只回滚 0002，0001 仍登记，随后可用真 0002 恢复', async () => {
    const workspace = createWorkspace('schedule-p1-migrate0002-')
    const handle = trackHandle(workspace)
    const migrations = loadBundledMigrations()
    expect(migrations.map((migration) => migration.version)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18])
    const [realOne] = migrations

    const brokenTwo: Migration = {
      version: 2,
      name: 'broken_two',
      sql: `
        CREATE TABLE broken_probe (id TEXT NOT NULL);
        INSERT INTO table_that_does_not_exist (id) VALUES ('boom');
      `,
      source: 'tests/fixtures/0002_broken_two.sql',
    }

    const error = await runMigrations(handle.db, {
      migrations: [realOne, brokenTwo],
      backupDir: workspace.backupDir,
    }).catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(MigrationError)
    expect((error as MigrationError).code).toBe('APPLY_FAILED')
    expect((error as MigrationError).version).toBe(2)
    expect((error as MigrationError).message).toContain('已回滚')

    // 0001 已提交、0002 整体回滚：只有 v1 登记，0002 的表/坏表都不存在。
    expect(currentSchemaVersion(handle.db)).toBe(1)
    expect(
      handle.db.prepare('SELECT COUNT(*) AS count FROM schema_migration').get(),
    ).toEqual({ count: 1 })
    expect(tableNames(handle)).toEqual(expect.arrayContaining(['item', 'board', 'board_card']))
    expect(tableNames(handle)).not.toContain('task_change')
    expect(tableNames(handle)).not.toContain('work_log')
    expect(tableNames(handle)).not.toContain('broken_probe')

    // 用真 0002–0010 恢复：只补应用 v2–v10，数据库可用。
    const recovered = await runMigrations(handle.db, {
      migrations,
      backupDir: workspace.backupDir,
    })
    expect(recovered.appliedVersions).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18])
    expect(recovered.currentVersion).toBe(18)
    expect(tableNames(handle)).toEqual(expect.arrayContaining(['task_change', 'work_log']))

    // 失败那次与恢复那次各生成一份迁移前备份。
    expect(backupCount(workspace.backupDir)).toBe(2)
  })

  it('0002 约束：seq 全局唯一、minutes 的 NULL/0 可区分且限 0–1440、同状态事件被拒', async () => {
    const temp = await createTempDatabase()
    try {
      const { db } = temp
      db.prepare(
        "INSERT INTO item (id, kind, origin_day) VALUES ('task-1', 'task', '2026-12-10')",
      ).run()

      const insertChange = (id: string, seq: number, fromState: string, toState: string) =>
        db
          .prepare(
            `INSERT INTO task_change
               (id, item_id, effective_day, recorded_at, seq, from_state, to_state, reason, reverses_id)
             VALUES (?, 'task-1', '2026-12-10', '2026-12-10T02:00:00.000Z', ?, ?, ?, NULL, NULL)`,
          )
          .run(id, seq, fromState, toState)

      insertChange('change-1', 1, 'pending', 'done')
      // seq 全局唯一（跨事项也唯一，这里先验证重复直接失败）。
      expect(() => insertChange('change-2', 1, 'pending', 'cancelled')).toThrowError(
        /UNIQUE constraint failed/,
      )
      // 同状态事件被 CHECK 拒绝。
      expect(() => insertChange('change-3', 2, 'done', 'done')).toThrowError(
        /CHECK constraint failed/,
      )
      // to_state 枚举校验。
      expect(() => insertChange('change-4', 3, 'pending', 'unknown')).toThrowError(
        /CHECK constraint failed/,
      )
      // effective_day 必须是 YYYY-MM-DD。
      expect(() =>
        db
          .prepare(
            `INSERT INTO task_change
               (id, item_id, effective_day, recorded_at, seq, from_state, to_state)
             VALUES ('change-5', 'task-1', '2026-2-3', '2026-12-10T02:00:00.000Z', 4, 'pending', 'done')`,
          )
          .run(),
      ).toThrowError(/CHECK constraint failed/)

      const insertLog = (id: string, minutes: number | null) =>
        db
          .prepare(
            `INSERT INTO work_log (id, item_id, work_day, minutes, created_at)
             VALUES (?, 'task-1', '2026-12-10', ?, '2026-12-10T02:00:00.000Z')`,
          )
          .run(id, minutes)

      insertLog('log-null', null)
      insertLog('log-zero', 0)
      insertLog('log-max', 1440)
      expect(
        db
          .prepare('SELECT minutes FROM work_log ORDER BY id ASC')
          .all() as Array<{ minutes: number | null }>,
      ).toEqual([{ minutes: 1440 }, { minutes: null }, { minutes: 0 }])
      expect(() => insertLog('log-over', 1441)).toThrowError(/CHECK constraint failed/)
      expect(() => insertLog('log-negative', -1)).toThrowError(/CHECK constraint failed/)
    } finally {
      temp.cleanup()
    }
  })
})
