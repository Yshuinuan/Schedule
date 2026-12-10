import { join } from 'node:path'

/**
 * 数据库路径约定（全部位于 Electron `userData` 下，安装目录只放程序）：
 *
 *   <userData>/db/app.db              主数据库文件
 *   <userData>/db/backups/app-*.db    迁移前一致性备份
 */

/** userData 下数据库目录名（与 `lifecycle/steps/dirs.ts` 的 DATA_DIR_NAMES 一致）。 */
export const DB_DIR_NAME = 'db'

/** 主数据库文件名。 */
export const DB_FILE_NAME = 'app.db'

/** 迁移前备份目录名。 */
export const BACKUP_DIR_NAME = 'backups'

/** 主数据库绝对路径。 */
export function databasePath(userDataPath: string): string {
  return join(userDataPath, DB_DIR_NAME, DB_FILE_NAME)
}

/** 迁移前备份目录绝对路径。 */
export function databaseBackupDir(userDataPath: string): string {
  return join(userDataPath, DB_DIR_NAME, BACKUP_DIR_NAME)
}
