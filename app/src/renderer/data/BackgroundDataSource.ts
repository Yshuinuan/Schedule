/** 背景（分区/预设/默认预设）数据源接口：页面只依赖本接口，不直接碰 IPC。 */
import type { AppSettingsDto, Day, ZoneDto, ZoneInput, ZonePresetDto } from '../../shared/api'

export interface BackgroundDataSource {
  /** 某日分区（按 zOrder, id 升序）；只在进入背景编辑时拉。 */
  zones(day: Day): Promise<ZoneDto[]>
  /** 整天整体替换；返回服务端重排后的分区。 */
  replaceZones(day: Day, zones: ZoneInput[]): Promise<ZoneDto[]>
  presets(): Promise<ZonePresetDto[]>
  savePreset(name: string, zones: ZoneInput[]): Promise<ZonePresetDto>
  removePreset(id: string): Promise<void>
  applyPreset(presetId: string | null, day: Day): Promise<ZoneDto[]>
  settings(): Promise<AppSettingsDto>
  setCloseToTray(enabled: boolean): Promise<void>
  setDefaultPreset(presetId: string | null): Promise<void>
}

/** 把 ZoneDto 转成可保存的属性（丢弃 id/day；顺序即层级）。 */
export function toZoneInput(zones: readonly ZoneDto[]): ZoneInput[] {
  return zones.map((zone) => ({
    name: zone.name,
    color: zone.color,
    x: zone.x,
    y: zone.y,
    w: zone.w,
    h: zone.h,
  }))
}
