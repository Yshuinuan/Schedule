import { describe, expect, it } from 'vitest'

import { createIpcBackgroundDataSource } from '../../src/renderer/data/backgroundIpcDataSource'
import { createMemoryBackgroundDataSource } from '../../src/renderer/data/backgroundMemoryDataSource'
import { makeMockApi } from './testDoubles'

const ZONES = [
  { name: '工作区', color: '#d9e8e2', x: 0.05, y: 0.1, w: 0.4, h: 0.6 },
  { name: '生活区', color: '#f3e3c3', x: 0.55, y: 0.1, w: 0.4, h: 0.6 },
]

describe('backgroundIpcDataSource：三条命令解包', () => {
  it('zone.list/replaceDay、preset/settings 透传并解包', async () => {
    const { api, calls, state } = makeMockApi()
    const mockZones = [
      {
        id: 'zone-1',
        day: '2026-12-14',
        name: '工作区',
        color: '#d9e8e2',
        x: 0.05,
        y: 0.1,
        w: 0.4,
        h: 0.6,
        zOrder: 0,
      },
      {
        id: 'zone-2',
        day: '2026-12-14',
        name: '生活区',
        color: '#f3e3c3',
        x: 0.55,
        y: 0.1,
        w: 0.4,
        h: 0.6,
        zOrder: 1,
      },
    ]
    api.zone.list = async (input) => {
      state.lastZoneListInput = input
      return { ok: true, data: mockZones }
    }
    api.zone.replaceDay = async (input) => {
      state.lastZoneReplaceDayInput = input
      return { ok: true, data: mockZones }
    }
    api.preset.list = async () => ({
      ok: true,
      data: [
        {
          id: 'preset-1',
          name: '周计划',
          zones: ZONES,
          createdAt: '2026-12-14T00:00:00.000Z',
        },
      ],
    })
    api.preset.applyToDay = async (input) => {
      state.lastPresetApplyToDayInput = input
      return { ok: true, data: mockZones }
    }
    const source = createIpcBackgroundDataSource(api)
    const zones = await source.zones('2026-12-14')
    expect(zones).toHaveLength(2)
    expect(state.lastZoneListInput).toEqual({ day: '2026-12-14' })

    const replaced = await source.replaceZones('2026-12-14', ZONES)
    expect(replaced[0]?.zOrder).toBe(0)
    expect(state.lastZoneReplaceDayInput).toEqual({ day: '2026-12-14', zones: ZONES })

    const presets = await source.presets()
    expect(presets[0]?.name).toBe('周计划')
    const saved = await source.savePreset('周计划', ZONES)
    expect(saved.name).toBe('周计划')
    expect(state.lastPresetSaveInput).toEqual({ name: '周计划', zones: ZONES })
    await source.removePreset('preset-1')
    expect(state.lastPresetRemoveInput).toEqual({ id: 'preset-1' })
    const applied = await source.applyPreset('preset-1', '2026-12-14')
    expect(applied.length).toBeGreaterThan(0)
    expect(state.lastPresetApplyToDayInput).toEqual({
      presetId: 'preset-1',
      day: '2026-12-14',
    })

    expect((await source.settings()).defaultPresetId).toBeNull()
    await source.setDefaultPreset('preset-1')
    expect(calls.settingsSetDefaultPreset).toBe(1)
  })
})

describe('backgroundMemoryDataSource：分区/预设/默认', () => {
  it('保存分区、同名覆盖、应用只替换当天、删除默认清空默认', async () => {
    const source = createMemoryBackgroundDataSource()
    const first = await source.replaceZones('2026-12-14', ZONES)
    expect(first).toHaveLength(2)
    expect(first[1]?.zOrder).toBe(1)
    expect(await source.zones('2026-12-15')).toEqual([])

    const preset = await source.savePreset('周计划', ZONES)
    const overwritten = await source.savePreset(' 周计划 ', [ZONES[0]!])
    expect(overwritten.id).toBe(preset.id)
    expect((await source.presets())[0]?.zones).toHaveLength(1)

    await source.setDefaultPreset(preset.id)
    expect((await source.settings()).defaultPresetId).toBe(preset.id)
    const applied = await source.applyPreset(preset.id, '2026-12-15')
    expect(applied).toHaveLength(1)
    expect(applied[0]?.day).toBe('2026-12-15')
    expect((await source.zones('2026-12-14'))).toHaveLength(2)

    await source.removePreset(preset.id)
    expect((await source.settings()).defaultPresetId).toBeNull()
    expect(await source.presets()).toEqual([])
    expect(await source.applyPreset(null, '2026-12-15')).toEqual([])
  })
})
