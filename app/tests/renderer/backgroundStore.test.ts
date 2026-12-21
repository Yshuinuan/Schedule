import { describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

import { useBackgroundStore } from '../../src/renderer/stores/background'
import { FakeBackgroundSource, TEST_DAY } from './testDoubles'

function setup() {
  setActivePinia(createPinia())
  const store = useBackgroundStore()
  const source = new FakeBackgroundSource()
  store.setSource(source)
  return { store, source }
}

describe('background store：分区本地暂存与保存', () => {
  it('进入编辑才拉分区；拖出/移动/缩放/层级/删除都只改本地，保存一次替换', async () => {
    const { store, source } = setup()
    expect(source.calls.zones).toBe(0)
    await store.openEdit(TEST_DAY)
    expect(source.calls.zones).toBe(1)
    expect(store.editOpen).toBe(true)

    const first = store.createZone({ x: 0.1, y: 0.2, w: 0.3, h: 0.2 })
    const second = store.createZone({ x: 0.2, y: 0.3, w: 0.4, h: 0.25 })
    expect(store.dirty).toBe(true)
    expect(store.zones).toHaveLength(2)
    expect(store.selectedId).toBe(second.id)

    store.updateZone(first.id, { name: '工作区', color: '#d9e8e2', x: 0.45, y: 0.5 })
    expect(store.zones[0]?.name).toBe('工作区')
    expect(store.zones[0]?.x).toBe(0.45)
    store.updateZone(first.id, { w: 2, h: 2 })
    expect(store.zones[0]?.w).toBeCloseTo(0.55)
    expect(store.zones[0]?.h).toBeCloseTo(0.5)
    expect(store.zones[0]?.x + store.zones[0]!.w).toBeCloseTo(1)

    store.moveZone(first.id, 1)
    expect(store.zones[1]?.id).toBe(first.id)
    expect(store.zones[1]?.zOrder).toBe(1)
    store.moveZone(first.id, -1)
    expect(store.zones[0]?.id).toBe(first.id)

    store.removeZone(second.id)
    expect(store.zones).toHaveLength(1)
    store.removeZone(first.id)
    expect(store.zones).toHaveLength(0)

    expect(source.calls.replaceZones).toBe(0)
    expect(await store.save()).toBe(true)
    expect(source.calls.replaceZones).toBe(1)
    expect(source.lastReplaceInput).toEqual({ day: TEST_DAY, zones: [] })
    expect(store.dirty).toBe(false)
  })

  it('保存失败：保留改动与编辑态，错误就地显示', async () => {
    const { store, source } = setup()
    await store.openEdit(TEST_DAY)
    store.createZone({ x: 0.1, y: 0.1, w: 0.3, h: 0.3 })
    source.replaceZones = async () => {
      throw new Error('数据库忙，请稍后再试')
    }
    expect(await store.save()).toBe(false)
    expect(store.error).toBe('数据库忙，请稍后再试')
    expect(store.zones).toHaveLength(1)
    expect(store.dirty).toBe(true)
    expect(await store.finishEdit()).toBe(false)
    expect(store.editOpen).toBe(true)
    expect(store.zones).toHaveLength(1)
  })

  it('无改动完成直接退出；切日重新拉该日分区', async () => {
    const { store, source } = setup()
    await store.openEdit(TEST_DAY)
    expect(await store.finishEdit()).toBe(true)
    expect(store.editOpen).toBe(false)
    expect(source.calls.replaceZones).toBe(0)

    await store.openEdit(TEST_DAY)
    source.zonesByDay['2026-12-11'] = [
      {
        id: 'zone-next',
        day: '2026-12-11',
        name: '次日',
        color: '#f3e3c3',
        x: 0,
        y: 0,
        w: 0.5,
        h: 0.5,
        zOrder: 0,
      },
    ]
    await store.loadForDay('2026-12-11')
    expect(store.day).toBe('2026-12-11')
    expect(store.zones.map((zone) => zone.name)).toEqual(['次日'])
    expect(source.calls.zones).toBe(3)
  })
})

describe('background store：预设与默认', () => {
  it('存为预设（同名覆盖）/应用只改当前日/删除默认清空默认', async () => {
    const { store, source } = setup()
    await store.openEdit(TEST_DAY)
    store.createZone({ x: 0.1, y: 0.1, w: 0.3, h: 0.3 })
    expect(await store.savePreset('周计划')).toBe(true)
    expect(source.lastSavePresetInput?.name).toBe('周计划')
    expect(store.presets.map((preset) => preset.name)).toEqual(['周计划'])

    store.createZone({ x: 0.5, y: 0.5, w: 0.2, h: 0.2 })
    expect(store.presetNameExists('周计划')).toBe(true)
    expect(await store.savePreset('周计划')).toBe(true)
    expect(store.presets[0]?.zones).toHaveLength(2)

    const preset = store.presets[0]!
    expect(await store.setDefaultPreset(preset.id)).toBe(true)
    expect(store.defaultPresetId).toBe(preset.id)
    expect(store.defaultPresetName).toBe('周计划')

    source.zonesByDay['2026-12-11'] = []
    expect(store.applyPreset(preset.id)).toBe(true)
    expect(source.calls.applyPreset).toBe(0)
    expect(store.zones).toHaveLength(2)
    expect(store.dirty).toBe(true)
    expect(await store.finishEdit()).toBe(true)
    expect(store.dirty).toBe(false)
    expect(source.lastReplaceInput).toEqual({ day: TEST_DAY, zones: preset.zones })

    expect(await store.removePreset(preset.id)).toBe(true)
    expect(source.settingsResult.defaultPresetId).toBeNull()
    expect(store.defaultPresetId).toBeNull()
    expect(store.presets).toEqual([])
  })

  it('预设应用失败保留当天原分区', async () => {
    const { store, source } = setup()
    await store.openEdit(TEST_DAY)
    store.createZone({ x: 0.1, y: 0.1, w: 0.3, h: 0.3 })
    expect(store.applyPreset('missing')).toBe(false)
    expect(source.calls.replaceZones).toBe(0)
    expect(store.presetError).toBe('预设不存在')
    expect(store.zones).toHaveLength(1)
  })
})
