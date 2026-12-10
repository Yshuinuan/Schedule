import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

import Database from 'better-sqlite3'
import type { Database as SqliteDatabase } from 'better-sqlite3'

import { AppErrorException, appError } from '../../shared/validation'
import { describeError, isSqliteBusyError, mapSqliteError } from './errors'

/**
 * SQLite 连接封装（主进程单写连接，短事务串行执行）。
 *
 * 每次开连接先置 `foreign_keys = ON`，并固定 WAL / synchronous=FULL /
 * busy_timeout=5000（数据库规范）。整个进程共用一个写连接：better-sqlite3
 * 是同步 API，同一连接上的事务天然串行；写命令由 services 用
 * `withImmediateTransaction` 包成 `BEGIN IMMEDIATE` 短事务。
 *
 * 锁超时映射见 `errors.ts`：`BUSY` + `retryable: true`，busy_timeout 之外不重试。
 */

/** busy_timeout（毫秒）：写锁竞争最多等这么久，之后映射为 BUSY。 */
export const BUSY_TIMEOUT_MS = 5000

/** 打开后的数据库句柄；关闭后不可再用。 */
export interface DatabaseHandle {
  readonly db: SqliteDatabase
  readonly path: string
  close(): void
}

function verifyConnectPragmas(db: SqliteDatabase, databaseFile: string): void {
  const foreignKeys = Number(db.pragma('foreign_keys', { simple: true }))
  if (foreignKeys !== 1) {
    throw new AppErrorException(
      appError('IO_FAILED', `数据库外键约束未能启用（${databaseFile}），请检查数据目录权限`, true),
    )
  }

  const journalMode = String(db.pragma('journal_mode', { simple: true })).toLowerCase()
  if (journalMode !== 'wal') {
    throw new AppErrorException(
      appError(
        'IO_FAILED',
        `数据库无法启用 WAL 模式（当前为 ${journalMode}，${databaseFile}）；请确认数据目录位于本地磁盘且可写`,
        true,
      ),
    )
  }

  const synchronous = Number(db.pragma('synchronous', { simple: true }))
  // SQLite pragma 值：0=OFF、1=NORMAL、2=FULL、3=EXTRA。
  if (synchronous !== 2) {
    throw new AppErrorException(
      appError('IO_FAILED', `数据库同步级别未设为 FULL（${databaseFile}）`, true),
    )
  }

  const busyTimeout = Number(db.pragma('busy_timeout', { simple: true }))
  if (busyTimeout !== BUSY_TIMEOUT_MS) {
    throw new AppErrorException(
      appError('IO_FAILED', `数据库忙等超时未设为 ${BUSY_TIMEOUT_MS}ms（${databaseFile}）`, true),
    )
  }
}

/**
 * 打开数据库并应用固定 pragmas。
 *
 * 失败时统一抛带可展示原因的 `IO_FAILED`（锁竞争场景由 errors.ts 映射为 BUSY）；
 * 不会创建空库覆盖旧库——文件打不开就停下，由启动编排显示错误并允许重试。
 */
export function openDatabase(databaseFile: string): DatabaseHandle {
  mkdirSync(dirname(databaseFile), { recursive: true })

  let db: SqliteDatabase
  try {
    db = new Database(databaseFile)
  } catch (error) {
    if (isSqliteBusyError(error)) mapSqliteError(error)
    throw new AppErrorException(
      appError('IO_FAILED', `无法打开数据库文件（${databaseFile}）：${describeError(error)}`, true),
    )
  }

  try {
    db.pragma('foreign_keys = ON')
    db.pragma(`busy_timeout = ${BUSY_TIMEOUT_MS}`)
    db.pragma('journal_mode = WAL')
    db.pragma('synchronous = FULL')
    verifyConnectPragmas(db, databaseFile)
  } catch (error) {
    closeQuietly(db)
    if (error instanceof AppErrorException) throw error
    if (isSqliteBusyError(error)) mapSqliteError(error)
    throw new AppErrorException(
      appError('IO_FAILED', `初始化数据库连接失败（${databaseFile}）：${describeError(error)}`, true),
    )
  }

  return {
    db,
    path: databaseFile,
    close: () => closeQuietly(db),
  }
}

function closeQuietly(db: SqliteDatabase): void {
  try {
    if (db.open) db.close()
  } catch {
    // 关闭失败不影响主流程；进程退出时由操作系统回收。
  }
}

/**
 * 在 `BEGIN IMMEDIATE` 短事务内执行写聚合。
 *
 * - `BEGIN IMMEDIATE` 立即拿写锁，避免读事务升级写事务时的死锁；
 * - 事务内任何 throw 都会回滚；
 * - SQLite 异常按契约错误码映射后抛出（锁超时 → BUSY 且可重试）。
 */
export function withImmediateTransaction<T>(db: SqliteDatabase, work: () => T): T {
  try {
    return db.transaction(work).immediate()
  } catch (error) {
    throw mapSqliteError(error)
  }
}

// ---------------------------------------------------------------------------
// 进程内单写连接（启动步骤打开，IPC handler 与后续业务服务共用）
// ---------------------------------------------------------------------------

let currentHandle: DatabaseHandle | null = null

/** 登记进程内数据库句柄；重复登记不同句柄视为编程错误。 */
export function setCurrentDatabase(handle: DatabaseHandle): void {
  if (currentHandle !== null && currentHandle !== handle) {
    throw new Error('数据库连接已存在：不能在同一进程内重复打开第二个主连接')
  }
  currentHandle = handle
}

/** 取进程内数据库句柄；未打开时抛错（说明调用发生在启动步骤之前）。 */
export function getCurrentDatabase(): DatabaseHandle {
  if (currentHandle === null) {
    throw new Error('数据库尚未打开：getCurrentDatabase() 只能在数据库启动步骤成功后调用')
  }
  return currentHandle
}

/** 当前是否已打开数据库（诊断 / 测试用）。 */
export function hasCurrentDatabase(): boolean {
  return currentHandle !== null
}

/** 关闭并注销进程内数据库句柄（幂等）。 */
export function closeCurrentDatabase(): void {
  if (currentHandle === null) return
  currentHandle.close()
  currentHandle = null
}
