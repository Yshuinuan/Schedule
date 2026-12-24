/** 背景数据源的 IPC 实现：解包 `window.api.zone/preset/settings` 的 Result。 */
import type {
  AppApi,
  AppSettingsDto,
  Day,
  ZoneDto,
  ZoneInput,
  ZonePresetDto,
} from '../../shared/api'
import type { BackgroundDataSource } from './BackgroundDataSource'
import { unwrapResult } from './ipcDataSource'

export function createIpcBackgroundDataSource(api: AppApi): BackgroundDataSource {
  return {
    async zones(day: Day): Promise<ZoneDto[]> {
      return unwrapResult(await api.zone.list({ day }))
    },
    async replaceZones(day: Day, zones: ZoneInput[]): Promise<ZoneDto[]> {
      return unwrapResult(await api.zone.replaceDay({ day, zones }))
    },
    async presets(): Promise<ZonePresetDto[]> {
      return unwrapResult(await api.preset.list())
    },
    async savePreset(name: string, zones: ZoneInput[]): Promise<ZonePresetDto> {
      return unwrapResult(await api.preset.save({ name, zones }))
    },
    async removePreset(id: string): Promise<void> {
      return unwrapResult(await api.preset.remove({ id }))
    },
    async applyPreset(presetId: string | null, day: Day): Promise<ZoneDto[]> {
      return unwrapResult(await api.preset.applyToDay({ presetId, day }))
    },
    async settings(): Promise<AppSettingsDto> {
      return unwrapResult(await api.settings.get())
    },
    async setCloseToTray(enabled) {
      unwrapResult(await api.settings.setCloseToTray(enabled))
    },
    async setDefaultPreset(presetId: string | null): Promise<void> {
      return unwrapResult(await api.settings.setDefaultPreset({ presetId }))
    },
  }
}
