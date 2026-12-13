import type { Database as SqliteDatabase } from 'better-sqlite3'

import type { AppSettingsDto } from '../../shared/api'
import { throwAppError } from '../../shared/validation'
import { withImmediateTransaction } from '../db/connection'
import { loadAppSettings, saveDefaultPreset } from '../db/repositories/settingsRepository'
import { findPresetById } from '../db/repositories/zoneRepository'

/**
 * 应用设置服务（D1 只有默认预设）：
 * - `get`：当前设置；
 * - `setDefaultPreset`：null 清除；非 null 必须存在（否则 INVALID_INPUT）。
 * 默认预设**只决定尚未建立的白板初始化**，不回溯历史板（由 board.get 首建分支消费）。
 */

export interface SettingsService {
  get(): AppSettingsDto
  setDefaultPreset(input: { presetId: string | null }): void
}

export interface SettingsServiceDeps {
  readonly db: SqliteDatabase
}

export function createSettingsService({ db }: SettingsServiceDeps): SettingsService {
  return {
    get() {
      return loadAppSettings(db)
    },

    setDefaultPreset(input) {
      withImmediateTransaction(db, () => {
        if (input.presetId !== null && findPresetById(db, input.presetId) === null) {
          throwAppError('INVALID_INPUT', '要设为默认的预设不存在，可能已被删除', false)
        }
        saveDefaultPreset(db, input.presetId)
      })
    },
  }
}
