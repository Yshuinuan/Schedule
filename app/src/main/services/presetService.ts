import { randomUUID } from 'node:crypto'

import type { Database as SqliteDatabase } from 'better-sqlite3'

import type { Day, ZoneDto, ZoneInput, ZonePresetDto } from '../../shared/api'
import { throwAppError } from '../../shared/validation'
import { withImmediateTransaction } from '../db/connection'
import { ensureBoardRow } from '../db/repositories/boardRepository'
import { loadAppSettings, saveDefaultPreset } from '../db/repositories/settingsRepository'
import {
  deletePresetRow,
  deleteZonesForDay,
  findPresetById,
  findPresetByName,
  insertPresetRow,
  insertZone,
  listPresets,
  listZones,
  replacePresetZones,
} from '../db/repositories/zoneRepository'
import type { Clock } from './clock'
import { MAX_ZONE_NAME_LENGTH, normalizeZoneInput } from './zoneGeometry'

/**
 * 分区预设服务（D1）：
 * - `list`：按 name 升序；
 * - `save`：**同名覆盖**（以 name 为唯一键，保留原 id/createdAt；不存在则新建）；
 * - `remove`：不存在幂等；若为默认预设在同事务里把 `app_settings.default_preset_id` 置 null；
 * - `applyToDay`：把预设复制成该日 zone 行（**新 id**，只替换该日；null = 清空该日）。
 * 预设只存分区属性（不含便签/装饰/日程）。
 */

export interface PresetService {
  list(): ZonePresetDto[]
  save(input: { name: string; zones: ZoneInput[] }): ZonePresetDto
  remove(input: { id: string }): void
  applyToDay(input: { presetId: string | null; day: Day }): ZoneDto[]
}

export interface PresetServiceDeps {
  readonly db: SqliteDatabase
  readonly clock: Clock
}

export function createPresetService({ db, clock }: PresetServiceDeps): PresetService {
  return {
    list() {
      return listPresets(db)
    },

    save(input) {
      const name = typeof input.name === 'string' ? input.name.trim() : ''
      if (name.length === 0) {
        throwAppError('INVALID_INPUT', '预设名称不能为空', false)
      }
      if (name.length > MAX_ZONE_NAME_LENGTH) {
        throwAppError('INVALID_INPUT', `预设名称不能超过 ${MAX_ZONE_NAME_LENGTH} 个字符`, false)
      }
      const zones = input.zones.map(normalizeZoneInput)

      return withImmediateTransaction(db, () => {
        const existing = findPresetByName(db, name)
        const presetId = existing?.id ?? randomUUID()
        if (existing === null) {
          insertPresetRow(db, { id: presetId, name, createdAt: clock.now().toISOString() })
        }
        // 同名覆盖：整体替换分区条目，保留预设行（id/createdAt 不变）。
        replacePresetZones(db, presetId, zones)
        const saved = findPresetById(db, presetId)
        if (saved === null) {
          throw new Error('保存预设后未能读回，数据库状态异常')
        }
        return saved
      })
    },

    remove(input) {
      withImmediateTransaction(db, () => {
        // 先清默认引用再删预设：app_settings.default_preset_id 对 zone_preset 有外键，
        // 先删被引用行会被 FK 拒绝（且会留下悬空默认）。
        if (loadAppSettings(db).defaultPresetId === input.id) {
          saveDefaultPreset(db, null)
        }
        deletePresetRow(db, input.id) // 不存在时 changes=0，幂等成功
      })
    },

    applyToDay(input) {
      return withImmediateTransaction(db, () => {
        ensureBoardRow(db, input.day, clock.now().toISOString())
        deleteZonesForDay(db, input.day)
        if (input.presetId === null) return []

        const preset = findPresetById(db, input.presetId)
        if (preset === null) {
          throwAppError('INVALID_INPUT', '预设不存在，可能已被删除，请刷新后重试', false)
        }
        const created: ZoneDto[] = preset.zones.map((zone, index) => ({
          id: randomUUID(),
          day: input.day,
          ...zone,
          zOrder: index,
        }))
        for (const zone of created) insertZone(db, zone)
        return listZones(db, input.day)
      })
    },
  }
}
