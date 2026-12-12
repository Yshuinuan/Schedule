import { unlink } from 'node:fs/promises'
import { join } from 'node:path'

import { getCurrentDatabase } from '../../db/connection'
import {
  deleteFileGcRow,
  listFileGcRows,
  updateFileGcError,
} from '../../db/repositories/resourceSearchRepository'
import { assetsDir } from '../../storage/paths'
import type { LifecycleContext, LifecycleStep } from './index'

/**
 * 后台清理步骤：处理 `file_gc` 回收队列里的副本文件。
 *
 * - 删除 `userData/assets/<storage_key>`；文件已不存在也算成功（队列行删除）；
 * - **单个失败不阻塞启动**：保留队列行并记录 `last_error`，下次启动再试；
 * - 只清理资源副本目录里的文件，**绝不触碰用户源文件**（源文件路径不在队列里）。
 */

export const FILE_GC_STEP_NAME = 'cleanup-asset-gc'

export interface FileGcStepOptions {
  readonly log?: (message: string) => void
}

export function createFileGcStep(options: FileGcStepOptions = {}): LifecycleStep {
  const log = options.log ?? ((message: string) => console.log(`[lifecycle] ${message}`))

  async function cleanup(context: LifecycleContext): Promise<void> {
    const { db } = getCurrentDatabase()
    const rows = listFileGcRows(db)
    if (rows.length === 0) {
      log('没有待回收的资源副本')
      return
    }

    const assets = assetsDir(context.userDataPath)
    let cleaned = 0
    for (const row of rows) {
      const filePath = join(assets, row.storageKey)
      try {
        try {
          await unlink(filePath)
        } catch (error) {
          if (!isNotFoundError(error)) throw error
        }
        deleteFileGcRow(db, row.storageKey)
        cleaned += 1
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        updateFileGcError(db, row.storageKey, message)
        log(`回收失败（下次启动重试）：${row.storageKey} — ${message}`)
      }
    }
    log(`资源副本回收完成：成功 ${cleaned} 个，失败 ${rows.length - cleaned} 个`)
  }

  return {
    name: FILE_GC_STEP_NAME,
    run: async (context) => {
      await cleanup(context)
    },
  }
}

function isNotFoundError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { readonly code?: unknown }).code === 'ENOENT'
  )
}
