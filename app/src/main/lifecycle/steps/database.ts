import { AppErrorException, appError, isAppError } from '../../../shared/validation'
import type { AppError } from '../../../shared/api'
import { openDatabase } from '../../db/connection'
import { closeCurrentDatabase, getCurrentDatabase, hasCurrentDatabase, setCurrentDatabase } from '../../db/connection'
import { MigrationError, loadBundledMigrations, runMigrations, currentSchemaVersion } from '../../db/migrate'
import type { Migration } from '../../db/migrate'
import { databaseBackupDir, databasePath } from '../../db/paths'
import type { LifecycleContext, LifecycleStep } from './index'

/**
 * 启动步骤：打开数据库并执行编号迁移。
 *
 * 行为：
 * - 打开 `userData/db/app.db`（固定 pragmas，见 db/connection.ts）；
 * - 迁移前用 SQLite 一致性备份接口写 `userData/db/backups/app-<UTC>.db`；
 * - 逐版本事务化迁移；失败回滚、关闭连接、抛出带可展示原因的 `IO_FAILED`；
 * - 版本高于程序 / checksum 变化 / 迁移文件缺失 → 拒绝启动（不删库、不建空库覆盖）；
 * - 成功后把单写连接登记到进程内，供 IPC handler 与后续服务使用；
 * - 幂等：同一进程重试启动时，若连接已打开则跳过重复初始化。
 *
 * 错误的最终展示与「重试 / 退出」由 `lifecycle/index.ts` 的启动失败分支负责。
 */

/** 数据库启动步骤的依赖注入项（测试用）。 */
export interface DatabaseStepOptions {
  /** 迁移列表；默认取构建期内联的 `app/migrations/*.sql`。 */
  readonly migrations?: readonly Migration[]
  /** 注入时钟（备份文件名、applied_at）。 */
  readonly now?: () => Date
  /** 诊断日志。 */
  readonly log?: (message: string) => void
}

/** 数据库启动成功后对外暴露的信息（日志 / 诊断 / 测试用）。 */
export interface DatabaseStepResult {
  readonly databaseFile: string
  readonly currentVersion: number
  readonly backupPath: string | null
}

function defaultLog(message: string): void {
  console.log(`[database] ${message}`)
}

/** 把启动过程中的任意异常收敛成可直接展示的契约错误（错误码固定为 IO_FAILED / BUSY）。 */
export function toStartupError(error: unknown, databaseFile: string): AppError {
  if (error instanceof AppErrorException) return error.appError
  if (isAppError(error)) return error
  if (error instanceof MigrationError) {
    // 版本 / 校验值问题不允许重试；备份或执行失败可让用户重试（磁盘恢复后）。
    const retryable = error.code === 'APPLY_FAILED' || error.code === 'BACKUP_FAILED'
    return appError('IO_FAILED', error.message, retryable)
  }
  const reason = error instanceof Error && error.message.length > 0 ? error.message : String(error)
  return appError('IO_FAILED', `数据库启动失败（${databaseFile}）：${reason}`, true)
}

/**
 * 打开数据库并迁移到最新结构。
 *
 * 幂等：若当前进程已有打开的连接（例如窗口创建失败后用户点「重试」），
 * 不重复打开第二个写连接，只读取当前版本返回。
 */
export async function openAndMigrateDatabase(
  userDataPath: string,
  options: DatabaseStepOptions = {},
): Promise<DatabaseStepResult> {
  const log = options.log ?? defaultLog
  const databaseFile = databasePath(userDataPath)

  if (hasCurrentDatabase()) {
    const existing = getCurrentDatabase()
    const currentVersion = currentSchemaVersion(existing.db)
    log(`数据库连接已打开（schema v${currentVersion}），跳过重复初始化：${existing.path}`)
    return { databaseFile: existing.path, currentVersion, backupPath: null }
  }

  log(`打开数据库：${databaseFile}`)
  const handle = openDatabase(databaseFile)

  try {
    const result = await runMigrations(handle.db, {
      migrations: options.migrations ?? loadBundledMigrations(),
      backupDir: databaseBackupDir(userDataPath),
      now: options.now,
      log,
    })
    setCurrentDatabase(handle)
    const backupSuffix = result.backupPath === null ? '' : `，迁移前备份 ${result.backupPath}`
    log(`数据库就绪：schema v${result.currentVersion}，文件 ${databaseFile}${backupSuffix}`)
    return {
      databaseFile: handle.path,
      currentVersion: result.currentVersion,
      backupPath: result.backupPath,
    }
  } catch (error) {
    handle.close()
    closeCurrentDatabase()
    throw error
  }
}

/** 构造可登记到 `steps/index.ts` 的启动步骤。 */
export function createDatabaseStep(options: DatabaseStepOptions = {}): LifecycleStep {
  return {
    name: 'open-database',
    async run(context: LifecycleContext) {
      const databaseFile = databasePath(context.userDataPath)
      try {
        await openAndMigrateDatabase(context.userDataPath, options)
      } catch (error) {
        const startupError = toStartupError(error, databaseFile)
        console.error(`[database] 启动失败（${startupError.code}）：${startupError.message}`)
        throw new AppErrorException(startupError)
      }
    },
  }
}
