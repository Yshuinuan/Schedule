import { afterEach, describe, expect, it, vi } from 'vitest'

import { createIpcDecorDataSource } from '../../src/renderer/data/decorIpcDataSource'
import { createMemoryDecorDataSource } from '../../src/renderer/data/decorMemoryDataSource'
import { makeMockApi } from './testDoubles'

describe('decorIpcDataSource：三条命令', () => {
  it('list/pickImage/saveToday 透传并解包 asset://', async () => {
    const { api, calls, state } = makeMockApi()
    const source = createIpcDecorDataSource(api)
    expect(await source.list('2026-12-14')).toEqual([])
    expect(state.lastDecorListInput).toEqual({ day: '2026-12-14' })

    const picked = await source.pickImage()
    expect(picked.url).toMatch(/^asset:\/\//)
    expect(calls.decorPickImage).toBe(1)

    const saved = await source.saveToday([
      { decorId: 'd1', assetId: picked.assetId, x: 0.1, y: 0.1, w: 0.2, h: 0.2 },
    ])
    expect(saved[0]?.url).toMatch(/^asset:\/\//)
    expect(state.lastDecorSaveTodayInput?.entries).toHaveLength(1)
  })
})

describe('decorMemoryDataSource：跨日版本与图片只建 asset', () => {
  afterEach(() => { vi.useRealTimers() })

  it('pickImage 返回 asset://，saveToday 写今天版本，历史读取更早版本', async () => {
    vi.useFakeTimers()
    // 当地凌晨 00:15，上海时区此时 UTC 仍是前一天。
    vi.setSystemTime(new Date(2026, 11, 14, 0, 15))
    const source = createMemoryDecorDataSource()
    const picked = await source.pickImage()
    expect(picked.url.startsWith('asset://')).toBe(true)
    expect(picked.width).toBeGreaterThan(0)

    const saved = await source.saveToday([
      { decorId: 'd1', assetId: picked.assetId, x: 0.1, y: 0.1, w: 0.2, h: 0.2 },
    ])
    expect(saved[0]?.zOrder).toBe(0)
    expect(saved[0]?.url).toBe(picked.url)
    expect(await source.list('2026-12-13')).toEqual([])
    expect(await source.list('2026-12-14')).toEqual(saved)
    vi.setSystemTime(new Date(2026, 11, 15, 0, 15))
    expect(await source.list('2026-12-15')).toEqual(saved)
    const changed = await source.saveToday([{ ...saved[0]!, x: 0.5 }])
    expect(await source.list('2026-12-15')).toEqual(changed)
    expect(await source.list('2026-12-14')).toEqual(saved)
    expect(await source.list('2020-01-01')).toEqual([])
  })
})
