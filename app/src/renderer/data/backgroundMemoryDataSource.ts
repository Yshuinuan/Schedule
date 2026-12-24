/** 背景数据源的内存兜底（浏览器预览；单测注入 fake）。 */
import type { AppSettingsDto, Day, ZoneDto, ZoneInput, ZonePresetDto } from '../../shared/api'
import { isValidDay } from '../../shared/date'
import type { BackgroundDataSource } from './BackgroundDataSource'

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

export function createMemoryBackgroundDataSource(): BackgroundDataSource {
  let seq = 0
  let closeToTray = false
  const zonesByDay = new Map<Day, ZoneDto[]>()
  const presets: ZonePresetDto[] = []
  let defaultPresetId: string | null = null

  function nextId(prefix: string): string {
    seq += 1
    return `${prefix}-${seq}`
  }

  function normalise(day: Day, inputs: readonly ZoneInput[]): ZoneDto[] {
    return inputs.map((input, index) => ({
      id: nextId('zone'),
      day,
      name: input.name.trim(),
      color: input.color,
      x: Math.min(Math.max(input.x, 0), 1),
      y: Math.min(Math.max(input.y, 0), 1),
      w: Math.min(Math.max(input.w, 0.05), 1),
      h: Math.min(Math.max(input.h, 0.05), 1),
      zOrder: index,
    }))
  }

  return {
    async zones(day: Day): Promise<ZoneDto[]> {
      if (!isValidDay(day)) throw new Error('日期不合法')
      return clone(zonesByDay.get(day) ?? [])
    },
    async replaceZones(day: Day, inputs: ZoneInput[]): Promise<ZoneDto[]> {
      if (!isValidDay(day)) throw new Error('日期不合法')
      const zones = normalise(day, inputs)
      zonesByDay.set(day, zones)
      return clone(zones)
    },
    async presets(): Promise<ZonePresetDto[]> {
      return clone([...presets].sort((a, b) => a.name.localeCompare(b.name)))
    },
    async savePreset(name: string, zones: ZoneInput[]): Promise<ZonePresetDto> {
      const trimmed = name.trim()
      if (trimmed === '' || trimmed.length > 50) throw new Error('预设名称需 1–50 字')
      const existing = presets.find((preset) => preset.name === trimmed)
      if (existing) {
        existing.zones = clone(zones)
        return clone(existing)
      }
      const preset: ZonePresetDto = {
        id: nextId('preset'),
        name: trimmed,
        zones: clone(zones),
        createdAt: new Date().toISOString(),
      }
      presets.push(preset)
      return clone(preset)
    },
    async removePreset(id: string): Promise<void> {
      const index = presets.findIndex((preset) => preset.id === id)
      if (index >= 0) presets.splice(index, 1)
      if (defaultPresetId === id) defaultPresetId = null
    },
    async applyPreset(presetId: string | null, day: Day): Promise<ZoneDto[]> {
      if (!isValidDay(day)) throw new Error('日期不合法')
      if (presetId === null) {
        zonesByDay.set(day, [])
        return []
      }
      const preset = presets.find((candidate) => candidate.id === presetId)
      if (!preset) throw new Error('预设不存在')
      const zones = normalise(day, preset.zones)
      zonesByDay.set(day, zones)
      return clone(zones)
    },
    async settings(): Promise<AppSettingsDto> {
      return { defaultPresetId, closeToTray }
    },
    async setCloseToTray(enabled) { closeToTray = enabled },
    async setDefaultPreset(presetId: string | null): Promise<void> {
      if (presetId !== null && !presets.some((preset) => preset.id === presetId)) {
        throw new Error('预设不存在')
      }
      defaultPresetId = presetId
    },
  }
}
