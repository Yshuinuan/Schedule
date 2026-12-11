import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { Database as SqliteDatabase } from 'better-sqlite3'

import { openDatabase, type DatabaseHandle } from '../../../src/main/db/connection'
import {
  loadBundledMigrations,
  runMigrations,
  type Migration,
  type MigrationRunResult,
} from '../../../src/main/db/migrate'
import type { Day } from '../../../src/shared/api'
import { createFixedClock, type FixedClock } from '../../../src/main/services/clock'

/**
 * 集成测试夹具：在系统临时目录建真实 SQLite 库，测试结束删除；
 * 绝不在项目目录或用户数据目录里留下 `*.db`。
 */

/** 固定「现在」：2026-12-10 10:00 本地时间（对应本地日 2026-12-10）。 */
export const TEST_NOW = new Date(2026, 11, 10, 10, 0, 0)
/** 昨天的本地日（历史补记 / 按日状态测试用）。 */
export const TEST_DAY_PREV: Day = '2026-12-09'
export const TEST_DAY: Day = '2026-12-10'
export const TEST_DAY_NEXT: Day = '2026-12-11'

export interface TempDatabaseOptions {
  /** 覆盖迁移列表（默认内置迁移）。 */
  readonly migrations?: readonly Migration[]
  /** 覆盖备份目录；`false` 表示不做备份。 */
  readonly backupDir?: string | false
  /** 覆盖固定时钟时刻。 */
  readonly clock?: Date
}

export interface TempDatabase {
  readonly root: string
  readonly databaseFile: string
  readonly backupDir: string
  readonly handle: DatabaseHandle
  readonly db: SqliteDatabase
  readonly clock: FixedClock
  readonly migrationResult: MigrationRunResult
  cleanup(): void
}

/** 建临时目录 + 真实库 + 跑迁移，返回可直接用于服务测试的上下文。 */
export async function createTempDatabase(
  options: TempDatabaseOptions = {},
): Promise<TempDatabase> {
  const root = mkdtempSync(join(tmpdir(), 'schedule-p1-'))
  const databaseFile = join(root, 'db', 'app.db')
  const backupDir = join(root, 'db', 'backups')
  const handle = openDatabase(databaseFile)

  try {
    const migrationResult = await runMigrations(handle.db, {
      migrations: options.migrations ?? loadBundledMigrations(),
      backupDir: options.backupDir === false ? undefined : (options.backupDir ?? backupDir),
    })
    return {
      root,
      databaseFile,
      backupDir,
      handle,
      db: handle.db,
      clock: createFixedClock(options.clock ?? TEST_NOW),
      migrationResult,
      cleanup: () => {
        handle.close()
        rmSync(root, { recursive: true, force: true })
      },
    }
  } catch (error) {
    handle.close()
    rmSync(root, { recursive: true, force: true })
    throw error
  }
}
