import { z } from 'zod'

import { CHANNELS } from '../../../shared/channels'
import type { PresetService } from '../../services/presetService'
import type { SettingsService } from '../../services/settingsService'
import type { ZoneService } from '../../services/zoneService'
import { registerHandler } from '../router'
import {
  presetApplyToDaySchema,
  presetRemoveSchema,
  presetSaveSchema,
  settingsSetDefaultPresetSchema,
  zoneListSchema,
  zoneReplaceDaySchema,
} from './inputSchemas'

/** `zone.*`：某日分区（按日独立；整体替换会重新生成 id、zOrder 重排）。 */
export function registerZoneHandlers(zoneService: ZoneService): void {
  registerHandler(CHANNELS.zone.list, zoneListSchema, (input) => zoneService.list(input))
  registerHandler(CHANNELS.zone.replaceDay, zoneReplaceDaySchema, (input) =>
    zoneService.replaceDay(input),
  )
}

/** `preset.*`：分区预设（同名覆盖保留 id；applyToDay 只替换该日）。 */
export function registerPresetHandlers(presetService: PresetService): void {
  registerHandler(CHANNELS.preset.list, z.void(), () => presetService.list())
  registerHandler(CHANNELS.preset.save, presetSaveSchema, (input) => presetService.save(input))
  registerHandler(CHANNELS.preset.remove, presetRemoveSchema, (input) =>
    presetService.remove(input),
  )
  registerHandler(CHANNELS.preset.applyToDay, presetApplyToDaySchema, (input) =>
    presetService.applyToDay(input),
  )
}

/** `settings.*`：D1 只有默认预设（只影响尚未建立的白板）。 */
export function registerSettingsHandlers(settingsService: SettingsService): void {
  registerHandler(CHANNELS.settings.get, z.void(), () => settingsService.get())
  registerHandler(CHANNELS.settings.setDefaultPreset, settingsSetDefaultPresetSchema, (input) =>
    settingsService.setDefaultPreset(input),
  )
}
