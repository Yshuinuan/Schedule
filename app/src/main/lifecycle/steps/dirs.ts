import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

/** 位于 Electron userData 下的固定数据目录（`%APPDATA%\<productName>\`）。 */
export const DATA_DIR_NAMES = ['db', 'assets', 'staging', 'logs'] as const

export type DataDirName = (typeof DATA_DIR_NAMES)[number]

/**
 * 在 userData 下创建 db/ assets/ staging/ logs/，返回创建后的绝对路径。
 * 幂等：目录已存在时 `recursive: true` 不报错。
 */
export function createDataDirs(userDataPath: string): string[] {
  return DATA_DIR_NAMES.map((name) => {
    const dirPath = join(userDataPath, name)
    mkdirSync(dirPath, { recursive: true })
    return dirPath
  })
}
