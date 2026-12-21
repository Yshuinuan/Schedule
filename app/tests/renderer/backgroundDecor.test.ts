import { describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

import { useBackgroundStore } from '../../src/renderer/stores/background'
import { FakeBackgroundSource, FakeDecorSource, TEST_DAY, makePickedImage } from './testDoubles'

function setup() {
  setActivePinia(createPinia())
  const store = useBackgroundStore()
  const source = new FakeBackgroundSource()
  const decor = new FakeDecorSource()
  store.setSource(source)
  store.setDecorSource(decor)
  return { store, source, decor }
}

describe('background store：装饰（D2）', () => {
  it('今天可添加/移动/独立调整宽高/层级/删除，保存一次 saveToday', async () => {
    const { store, decor } = setup()
    await store.openEdit(TEST_DAY, TEST_DAY)
    expect(store.decorEditable).toBe(true)
    const picked = makePickedImage({ assetId: 'asset-1', width: 1200, height: 800 })
    const entry = store.createDecor(picked, { x: 0.3, y: 0.3, w: 0.3, h: 0.2 })
    expect(entry.url.startsWith('asset://')).toBe(true)
    expect(store.decorDirty).toBe(true)
    store.updateDecor(entry.decorId, { x: 0.4, y: 0.35 })
    expect(store.decorEntries[0]?.x).toBe(0.4)
    store.createDecor(picked, { x: 0.1, y: 0.1, w: 0.2, h: 0.2 })
    store.moveDecor(entry.decorId, 1)
    expect(store.decorEntries[1]?.decorId).toBe(entry.decorId)
    store.moveDecor(entry.decorId, -1)
    expect(store.decorEntries[0]?.decorId).toBe(entry.decorId)
    store.removeDecor(store.decorEntries[1]!.decorId)
    expect(store.decorEntries).toHaveLength(1)

    expect(await store.save()).toBe(true)
    expect(decor.calls.saveToday).toBe(1)
    expect(decor.lastSaveInput).toEqual([
      {
        decorId: entry.decorId,
        assetId: 'asset-1',
        x: 0.4,
        y: 0.35,
        w: 0.3,
        h: 0.2,
      },
    ])
    expect(store.decorDirty).toBe(false)
  })

  it('移出四条边再回来不改变图片宽高，包括细长图片', async () => {
    const { store, source, decor } = setup()
    await store.openEdit(TEST_DAY)
    for (const w of [0.35, 0.025]) {
      const { decorId } = store.createDecor(makePickedImage(), { x: 0.1, y: 0.1, w, h: 0.45 })
      store.updateDecor(decorId, { x: 1.1, y: 1.1 })
      expect(store.selectedDecor).toMatchObject({ x: 1 - Math.min(.035, w / 2), y: .965, w, h: 0.45 })
      store.updateDecor(decorId, { x: -1, y: -1 })
      expect(store.selectedDecor).toMatchObject({ x: Math.min(.035, w / 2) - w, y: .035 - .45, w, h: 0.45 })
      store.updateDecor(decorId, { x: 0.1, y: 0.1 })
      expect(store.selectedDecor).toMatchObject({ x: 0.1, y: 0.1, w, h: 0.45 })
    }
    await store.finishEdit()
    expect(source.calls.replaceZones).toBe(0)
    expect(decor.lastSaveInput?.map(entry => entry.w)).toEqual([0.35, 0.025])
  })

  it('历史/未来只读：不写装饰、显示只读', async () => {
    const { store, decor } = setup()
    await store.openEdit('2026-12-11', TEST_DAY)
    expect(store.decorEditable).toBe(false)
    expect(store.today).toBe(TEST_DAY)
    expect(await store.pickDecorImage()).toBeNull()
    expect(await store.save()).toBe(true)
    expect(decor.calls.saveToday).toBe(0)
  })

  it('装饰保存失败保留改动与编辑态', async () => {
    const { store, decor } = setup()
    await store.openEdit(TEST_DAY, TEST_DAY)
    store.createDecor(makePickedImage({ assetId: 'asset-1' }), { x: 0.1, y: 0.1, w: 0.2, h: 0.2 })
    decor.saveToday = async () => {
      throw new Error('磁盘副本已丢失')
    }
    expect(await store.save()).toBe(false)
    expect(store.decorError).toBe('磁盘副本已丢失')
    expect(store.decorEntries).toHaveLength(1)
    expect(store.decorDirty).toBe(true)
    expect(await store.finishEdit()).toBe(false)
    expect(store.editOpen).toBe(true)
  })

  it('只接受 asset://，加载时过滤 file://', async () => {
    const { store, decor } = setup()
    decor.listByDay[TEST_DAY] = [
      {
        decorId: 'd1',
        assetId: 'a1',
        url: 'asset://' + 'a'.repeat(64) + '.png',
        x: 0,
        y: 0,
        w: 0.2,
        h: 0.2,
        zOrder: 0,
      },
      {
        decorId: 'd2',
        assetId: 'a2',
        url: 'file:///C:/secret.png',
        x: 0,
        y: 0,
        w: 0.2,
        h: 0.2,
        zOrder: 1,
      },
    ]
    await store.openEdit(TEST_DAY, TEST_DAY)
    expect(store.decorEntries.map((entry) => entry.decorId)).toEqual(['d1'])
  })
})
