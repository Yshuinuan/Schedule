import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import Database from 'better-sqlite3'
import { afterEach, describe, expect, it } from 'vitest'

import { AppErrorException, appError } from '../../../src/shared/validation'
import { closeCurrentDatabase } from '../../../src/main/db/connection'
import { MigrationError } from '../../../src/main/db/migrate'
import { databasePath } from '../../../src/main/db/paths'
import {
  createDatabaseStep,
  openAndMigrateDatabase,
  toStartupError,
} from '../../../src/main/lifecycle/steps/database'
import { runLifecycleSteps } from '../../../src/main/lifecycle/steps'

/**
 * 启动编排：数据库步骤打开库 + 迁移；启动失败映射为可展示的 IO_FAILED；
 * DB 版本高于程序时拒绝启动（不建空库、不覆盖原库）。
 */

const roots: string[] = []

afterEach(() => {
  closeCurrentDatabase()
  while (roots.length > 0) {
    const root = roots.pop()
    if (root !== undefined) rmSync(root, { recursive: true, force: true })
  }
})

function createUserDataRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'schedule-p1-userdata-'))
  roots.push(root)
  return root
}

function readSchemaVersionRows(databaseFile: string): number {
  const db = new Database(databaseFile, { readonly: true })
  try {
    const row = db.prepare('SELECT COUNT(*) AS count FROM schema_migration').get() as {
      count: number
    }
    return row.count
  } finally {
    db.close()
  }
}

describe('数据库启动步骤', () => {
  it('打开并迁移成功：库文件、备份、版本就绪；重复调用短路跳过', async () => {
    const root = createUserDataRoot()

    const first = await openAndMigrateDatabase(root)
    expect(first.currentVersion).toBe(13)
    expect(existsSync(first.databaseFile)).toBe(true)
    expect(first.databaseFile).toBe(databasePath(root))
    expect(first.backupPath).not.toBeNull()
    expect(readSchemaVersionRows(first.databaseFile)).toBe(13)

    const second = await openAndMigrateDatabase(root)
    expect(second.currentVersion).toBe(13)
    expect(second.backupPath).toBeNull()
    expect(second.databaseFile).toBe(first.databaseFile)
  })

  it('runLifecycleSteps 依次建目录并打开库（幂等）', async () => {
    const root = createUserDataRoot()

    await runLifecycleSteps({ userDataPath: root })
    for (const dirName of ['db', 'assets', 'staging', 'logs']) {
      expect(existsSync(join(root, dirName))).toBe(true)
    }
    expect(existsSync(databasePath(root))).toBe(true)
    expect(readSchemaVersionRows(databasePath(root))).toBe(13)

    // 第二次启动：目录已存在、迁移已是最新，不应报错也不应重复迁移。
    await runLifecycleSteps({ userDataPath: root })
    expect(readSchemaVersionRows(databasePath(root))).toBe(13)
  })

  it('数据库版本高于程序时，启动步骤抛出 IO_FAILED（不可重试）并提示匹配版本', async () => {
    const root = createUserDataRoot()
    await runLifecycleSteps({ userDataPath: root })
    closeCurrentDatabase()

    const future = new Database(databasePath(root))
    try {
      future
        .prepare('INSERT INTO schema_migration (version, checksum, applied_at) VALUES (?, ?, ?)')
        .run(14, 'sha256:future', '2026-12-10T02:00:00.000Z')
    } finally {
      future.close()
    }

    let error: unknown
    try {
      await createDatabaseStep({ log: () => {} }).run({ userDataPath: root })
    } catch (caught) {
      error = caught
    }

    expect(error).toBeInstanceOf(AppErrorException)
    const startupError = (error as AppErrorException).appError
    expect(startupError.code).toBe('IO_FAILED')
    expect(startupError.retryable).toBe(false)
    expect(startupError.message).toContain('匹配版本')
  })

  it('打不开数据库文件时抛出可展示的 IO_FAILED，且不创建空库覆盖', async () => {
    const root = createUserDataRoot()
    // 在数据库文件位置放一个同名目录，模拟文件被占用 / 权限异常。
    mkdirSync(join(root, 'db', 'app.db'), { recursive: true })

    const error = await openAndMigrateDatabase(root).catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(AppErrorException)
    const startupError = (error as AppErrorException).appError
    expect(startupError.code).toBe('IO_FAILED')
    expect(startupError.retryable).toBe(true)
    expect(startupError.message).toContain('无法打开数据库文件')
    // 原路径仍是我们放置的目录，没有被静默删掉重建。
    expect(existsSync(join(root, 'db', 'app.db'))).toBe(true)
  })
})

describe('启动错误映射', () => {
  it('版本/校验值类迁移错误 → IO_FAILED 不可重试', () => {
    const mismatch = toStartupError(
      new MigrationError('CHECKSUM_MISMATCH', '迁移校验值变化'),
      'D:/data/app.db',
    )
    expect(mismatch.code).toBe('IO_FAILED')
    expect(mismatch.retryable).toBe(false)
    expect(mismatch.message).toContain('迁移校验值变化')

    const newer = toStartupError(
      new MigrationError('DB_NEWER_THAN_APP', '数据库版本更高'),
      'D:/data/app.db',
    )
    expect(newer.code).toBe('IO_FAILED')
    expect(newer.retryable).toBe(false)
  })

  it('备份/执行失败 → IO_FAILED 可重试', () => {
    const applyFailed = toStartupError(
      new MigrationError('APPLY_FAILED', '迁移执行失败'),
      'D:/data/app.db',
    )
    expect(applyFailed.code).toBe('IO_FAILED')
    expect(applyFailed.retryable).toBe(true)

    const backupFailed = toStartupError(
      new MigrationError('BACKUP_FAILED', '备份失败'),
      'D:/data/app.db',
    )
    expect(backupFailed.retryable).toBe(true)
  })

  it('契约错误原样保留（例如锁竞争 BUSY）', () => {
    const busy = toStartupError(
      new AppErrorException(appError('BUSY', '数据库正忙，请稍后重试', true)),
      'D:/data/app.db',
    )
    expect(busy.code).toBe('BUSY')
    expect(busy.retryable).toBe(true)
  })

  it('未知异常 → IO_FAILED 可重试，并带上数据库绝对路径', () => {
    const generic = toStartupError(new Error('磁盘不可用'), 'D:/data/app.db')
    expect(generic.code).toBe('IO_FAILED')
    expect(generic.retryable).toBe(true)
    expect(generic.message).toContain('D:/data/app.db')
  })
})
