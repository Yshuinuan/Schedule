import { createHash } from 'node:crypto'
import { existsSync, mkdirSync } from 'node:fs'
import { basename, join } from 'node:path'

import type { Database as SqliteDatabase } from 'better-sqlite3'

import { describeError, mapSqliteError } from './errors'

/**
 * 编号 SQL 迁移引擎。
 *
 * 规则（数据库规范）：
 * - 迁移文件按 `NNNN_name.sql` 编号，一经交付只读；结构调整必须新增迁移；
 * - 迁移记录表 `schema_migration(version, checksum, applied_at)`，checksum 用 sha256；
 * - 应用迁移前用 SQLite 一致性备份接口 `db.backup()` 生成
 *   `db/backups/app-<时间戳>.db`（禁止复制运行中主文件）；
 * - 逐版本在 `BEGIN IMMEDIATE` 事务中执行并登记，任一步失败回滚并停止启动业务；
 * - 数据库版本高于程序、已登记迁移 checksum 变化、已登记迁移文件缺失时拒绝启动，
 *   提示使用匹配版本；任何情况下都不删库重建。
 *
 * 迁移 SQL 的唯一真源是 `app/migrations/*.sql`。为让打包后的 asar 也能读到迁移，
 * 本模块用 `import.meta.glob(..., { query: '?raw', eager: true })` 在构建期把源文本
 * 内联进 main bundle；checksum 只按内联的源文本计算（归一化 CRLF→LF），不按构建
 * 产物计算，保证 dev / 打包 / 测试三处一致。
 */

/** 迁移文件名规则：四位编号 + 下划线 + 名称 + `.sql`。 */
export const MIGRATION_FILE_PATTERN = /^(\d{4})_([A-Za-z0-9][A-Za-z0-9_-]*)\.sql$/

/** 一个已加载的迁移。 */
export interface Migration {
  /** 版本号，取自文件名 NNNN 前缀。 */
  readonly version: number
  /** 迁移名，取自文件名（不含编号与扩展名）。 */
  readonly name: string
  /** SQL 源文本（checksum 只按它计算）。 */
  readonly sql: string
  /** 来源标签，用于日志与排查（例如 `migrations/0001_init.sql`）。 */
  readonly source: string
}

/** 迁移引擎错误码；启动步骤再映射为契约里的 `IO_FAILED`。 */
export type MigrationErrorCode =
  | 'INVALID_MIGRATION_FILE'
  | 'DUPLICATE_VERSION'
  | 'DB_NEWER_THAN_APP'
  | 'BROKEN_RECORD'
  | 'MIGRATION_RECORD_MISSING'
  | 'CHECKSUM_MISMATCH'
  | 'BACKUP_FAILED'
  | 'APPLY_FAILED'

/** 迁移引擎的结构化错误；`message` 可直接展示给用户。 */
export class MigrationError extends Error {
  readonly code: MigrationErrorCode
  readonly version: number | null

  constructor(
    code: MigrationErrorCode,
    message: string,
    options: { version?: number; cause?: unknown } = {},
  ) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined)
    this.name = 'MigrationError'
    this.code = code
    this.version = options.version ?? null
  }
}

/** 计算迁移源文本的 sha256 校验值（归一化 CRLF，前缀标注算法）。 */
export function checksumOf(sql: string): string {
  const normalized = sql.replace(/\r\n/g, '\n')
  const digest = createHash('sha256').update(normalized, 'utf8').digest('hex')
  return `sha256:${digest}`
}

/**
 * 把「源文件路径 + SQL 文本」列表解析成按版本升序的迁移。
 * 文件名不合法、版本重复、空列表之外的问题都抛 `MigrationError`。
 */
export function parseMigrations(
  sources: ReadonlyArray<{ readonly path: string; readonly sql: string }>,
): Migration[] {
  const migrations: Migration[] = []

  for (const source of sources) {
    const fileName = basename(source.path)
    const match = MIGRATION_FILE_PATTERN.exec(fileName)
    if (match === null) {
      throw new MigrationError(
        'INVALID_MIGRATION_FILE',
        `迁移文件名不合法：${source.path}（要求 NNNN_name.sql）`,
      )
    }
    migrations.push({
      version: Number(match[1]),
      name: match[2],
      sql: source.sql,
      source: `migrations/${fileName}`,
    })
  }

  migrations.sort((left, right) => left.version - right.version)

  for (let index = 0; index < migrations.length; index += 1) {
    const current = migrations[index]
    if (current.version <= 0) {
      throw new MigrationError(
        'INVALID_MIGRATION_FILE',
        `迁移版本号必须为正整数：${current.source}`,
        { version: current.version },
      )
    }
    const previous = migrations[index - 1]
    if (previous !== undefined && previous.version === current.version) {
      throw new MigrationError(
        'DUPLICATE_VERSION',
        `迁移版本号重复：v${current.version}（${previous.source} 与 ${current.source}）`,
        { version: current.version },
      )
    }
  }

  return migrations
}

/**
 * 构建期内联的迁移源文本（eager `?raw`）。
 * 新增迁移只需新增 `app/migrations/NNNN_name.sql`，无需改任何 import。
 */
const bundledMigrationSources: Record<string, string> = import.meta.glob(
  '../../../migrations/*.sql',
  { query: '?raw', import: 'default', eager: true },
)

/** 加载程序内置的迁移（按版本升序）。 */
export function loadBundledMigrations(): Migration[] {
  return parseMigrations(
    Object.entries(bundledMigrationSources).map(([path, sql]) => ({ path, sql })),
  )
}

/**
 * 读取数据库当前已登记的最高迁移版本；登记表不存在时返回 0。
 * 只在数据库已打开并完成迁移后调用（启动步骤幂等短路、测试断言用）。
 */
export function currentSchemaVersion(db: SqliteDatabase): number {
  const table = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'schema_migration'")
    .get() as { readonly name: string } | undefined
  if (table === undefined) return 0
  const row = db
    .prepare('SELECT MAX(version) AS version FROM schema_migration')
    .get() as { readonly version: number | null }
  return row.version ?? 0
}

/** 迁移执行结果。 */
export interface MigrationRunResult {
  /** 本次运行前数据库已登记的版本（最高）。 */
  readonly previousVersion: number
  /** 本次运行后数据库的版本（最高）。 */
  readonly currentVersion: number
  /** 本次实际应用的版本（按升序；空数组表示已是最新）。 */
  readonly appliedVersions: readonly number[]
  /** 本次生成的一致性备份路径；无需迁移时为 null。 */
  readonly backupPath: string | null
}

/** 迁移执行选项。 */
export interface RunMigrationsOptions {
  /** 迁移列表（生产用 `loadBundledMigrations()`，测试可注入失败迁移）。 */
  readonly migrations: readonly Migration[]
  /** 迁移前一致性备份目录；省略时不做备份（仅供只读校验场景）。 */
  readonly backupDir?: string
  /** 注入时钟，用于备份文件名与 applied_at。 */
  readonly now?: () => Date
  /** 诊断日志（阶段、版本、备份路径；不记录用户数据）。 */
  readonly log?: (message: string) => void
}

interface AppliedMigrationRow {
  readonly version: number
  readonly checksum: string
  readonly applied_at: string
}

/** 读取版本之前引导出的登记表结构（0001 迁移里也有 IF NOT EXISTS 的正式版本）。 */
const BOOTSTRAP_SCHEMA_MIGRATION_SQL = `
  CREATE TABLE IF NOT EXISTS schema_migration (
    version    INTEGER PRIMARY KEY NOT NULL,
    checksum   TEXT NOT NULL,
    applied_at TEXT NOT NULL
  )
`

function formatVersion(version: number): string {
  return `v${String(version).padStart(4, '0')}`
}

function readAppliedMigrations(db: SqliteDatabase): AppliedMigrationRow[] {
  return db
    .prepare('SELECT version, checksum, applied_at FROM schema_migration ORDER BY version ASC')
    .all() as AppliedMigrationRow[]
}

/** 备份文件名：`app-20261210T021245123Z.db`（UTC，文件名不含冒号，Windows 合法）。 */
function backupFileName(now: Date): string {
  const stamp = now.toISOString().replace(/[-:]/g, '').replace('.', '')
  return `app-${stamp}.db`
}

function uniqueBackupPath(backupDir: string, now: Date): string {
  const base = backupFileName(now)
  let candidate = join(backupDir, base)
  if (!existsSync(candidate)) return candidate
  const stem = base.replace(/\.db$/, '')
  for (let suffix = 1; ; suffix += 1) {
    candidate = join(backupDir, `${stem}-${suffix}.db`)
    if (!existsSync(candidate)) return candidate
  }
}

async function createMigrationBackup(
  db: SqliteDatabase,
  backupDir: string,
  now: Date,
): Promise<string> {
  try {
    mkdirSync(backupDir, { recursive: true })
  } catch (error) {
    throw new MigrationError(
      'BACKUP_FAILED',
      `无法创建迁移备份目录（${backupDir}）：${describeError(error)}`,
      { cause: error },
    )
  }

  const destination = uniqueBackupPath(backupDir, now)
  try {
    // SQLite 一致性备份接口：对运行中的库做页面级快照，不复制 WAL 主文件。
    await db.backup(destination)
  } catch (error) {
    throw new MigrationError(
      'BACKUP_FAILED',
      `迁移前一致性备份失败，已停止启动（目标：${destination}）：${describeError(error)}`,
      { cause: error },
    )
  }
  return destination
}

/**
 * 校验已登记记录与程序内置迁移是否匹配；不匹配时抛 `MigrationError` 拒绝启动。
 * 必须在生成备份/应用迁移之前调用。
 */
function verifyAppliedMigrations(
  applied: readonly AppliedMigrationRow[],
  migrations: readonly Migration[],
  knownMaxVersion: number,
): void {
  const appliedMaxVersion = applied.at(-1)?.version ?? 0

  // 数据库比程序新：旧程序打开新库会写坏结构，直接拒绝。
  if (appliedMaxVersion > knownMaxVersion) {
    throw new MigrationError(
      'DB_NEWER_THAN_APP',
      `数据库版本（${formatVersion(appliedMaxVersion)}）高于当前程序支持的版本（${formatVersion(knownMaxVersion)}），请使用匹配版本的软件。为保护数据，本次启动已停止；可先用旧版程序打开，或从 db/backups 恢复。`,
      { version: appliedMaxVersion },
    )
  }

  // 已登记版本必须从 1 连续；缺号说明库被其他版本程序改过或记录损坏。
  for (let index = 0; index < applied.length; index += 1) {
    const expected = index + 1
    const actual = applied[index].version
    if (actual !== expected) {
      throw new MigrationError(
        'BROKEN_RECORD',
        `迁移记录不连续：缺少 ${formatVersion(expected)}，却出现 ${formatVersion(actual)}。请使用匹配版本或从 db/backups 恢复。`,
        { version: actual },
      )
    }
  }

  const byVersion = new Map<number, Migration>(migrations.map((migration) => [migration.version, migration]))

  for (const record of applied) {
    const migration = byVersion.get(record.version)
    if (migration === undefined) {
      throw new MigrationError(
        'MIGRATION_RECORD_MISSING',
        `数据库已登记迁移 ${formatVersion(record.version)}（${record.applied_at}），但当前程序没有对应的迁移文件（程序最高支持 ${formatVersion(knownMaxVersion)}），请使用匹配版本的软件。`,
        { version: record.version },
      )
    }
    const actualChecksum = checksumOf(migration.sql)
    if (actualChecksum !== record.checksum) {
      throw new MigrationError(
        'CHECKSUM_MISMATCH',
        `迁移 ${formatVersion(record.version)}（${migration.source}）的校验值与数据库登记值不一致，拒绝启动以免破坏数据。请使用匹配版本，或从 db/backups 恢复。`,
        { version: record.version },
      )
    }
  }
}

/**
 * 执行迁移。幂等：已应用版本不会重复执行；无待应用迁移时不备份、不写库。
 *
 * @returns 本次运行的版本变化、已应用版本与备份路径
 * @throws MigrationError 版本/校验值不匹配、备份失败或迁移执行失败（含回滚）
 * @throws AppErrorException 引导登记表等环节的 SQLite 锁竞争（BUSY）与 IO 失败
 */
export async function runMigrations(
  db: SqliteDatabase,
  options: RunMigrationsOptions,
): Promise<MigrationRunResult> {
  const now = options.now ?? (() => new Date())
  const log = options.log ?? (() => {})
  const migrations = parseMigrations(
    options.migrations.map((migration) => ({
      path: migration.source,
      sql: migration.sql,
    })),
  )

  try {
    db.exec(BOOTSTRAP_SCHEMA_MIGRATION_SQL)
  } catch (error) {
    throw mapSqliteError(error)
  }

  const applied = readAppliedMigrations(db)
  const knownMaxVersion = migrations.at(-1)?.version ?? 0
  const appliedMaxVersion = applied.at(-1)?.version ?? 0

  verifyAppliedMigrations(applied, migrations, knownMaxVersion)

  const pending = migrations.filter((migration) => migration.version > appliedMaxVersion)
  if (pending.length === 0) {
    log(`[migrate] 数据库结构已是最新（${formatVersion(appliedMaxVersion)}），无需迁移`)
    return {
      previousVersion: appliedMaxVersion,
      currentVersion: appliedMaxVersion,
      appliedVersions: [],
      backupPath: null,
    }
  }

  let backupPath: string | null = null
  if (options.backupDir !== undefined) {
    backupPath = await createMigrationBackup(db, options.backupDir, now())
    log(`[migrate] 迁移前一致性备份：${backupPath}`)
  }

  const appliedVersions: number[] = []
  for (const migration of pending) {
    const checksum = checksumOf(migration.sql)
    try {
      db.transaction(() => {
        db.exec(migration.sql)
        db.prepare(
          'INSERT INTO schema_migration (version, checksum, applied_at) VALUES (?, ?, ?)',
        ).run(migration.version, checksum, now().toISOString())
      }).immediate()
    } catch (error) {
      throw new MigrationError(
        'APPLY_FAILED',
        `迁移 ${formatVersion(migration.version)}（${migration.source}）执行失败，本次事务已回滚，原数据库未被修改。原因：${describeError(error)}`,
        { version: migration.version, cause: error },
      )
    }
    appliedVersions.push(migration.version)
    log(`[migrate] 已应用迁移 ${formatVersion(migration.version)} ${migration.name}`)
  }

  return {
    previousVersion: appliedMaxVersion,
    currentVersion: migrations.at(-1)?.version ?? appliedMaxVersion,
    appliedVersions,
    backupPath,
  }
}
