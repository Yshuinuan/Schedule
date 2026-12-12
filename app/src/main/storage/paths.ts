import { join } from 'node:path'

/**
 * 资源存储路径约定（全部位于 Electron `userData` 下）：
 *
 *   <userData>/assets/<storage_key>   资源副本（每个内容哈希只存一份）
 *   <userData>/staging/               导入中转（流式复制 + 校验，成功后 rename 走）
 *
 * 与 `lifecycle/steps/dirs.ts` 的 DATA_DIR_NAMES 保持一致；用户源文件永不移动/删除。
 */

export const ASSETS_DIR_NAME = 'assets'
export const STAGING_DIR_NAME = 'staging'

export function assetsDir(userDataPath: string): string {
  return join(userDataPath, ASSETS_DIR_NAME)
}

export function stagingDir(userDataPath: string): string {
  return join(userDataPath, STAGING_DIR_NAME)
}

/** 副本文件名 = 内容哈希 + 原扩展名（扩展名只保留安全字符，缺省为空）。 */
export function storageKeyFor(sha256: string, originalFileName: string): string {
  const dotIndex = originalFileName.lastIndexOf('.')
  const rawExtension = dotIndex >= 0 ? originalFileName.slice(dotIndex) : ''
  const extension = /^\.[A-Za-z0-9]{1,10}$/.test(rawExtension) ? rawExtension.toLowerCase() : ''
  return `${sha256}${extension}`
}
