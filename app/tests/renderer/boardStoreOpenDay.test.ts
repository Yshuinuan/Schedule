import { describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

import { useBoardStore } from '../../src/renderer/stores/board'
import { FakeBoardSource, TEST_DAY } from './testDoubles'

function setup(): { store: ReturnType<typeof useBoardStore>; source: FakeBoardSource } {
  setActivePinia(createPinia())
  const store = useBoardStore()
  const source = new FakeBoardSource()
  return { store, source }
}

describe('board store：日历跳转到任意日期', () => {
  it('openDay 加载该日板面；窗口外日期可自由前后翻', async () => {
    const { store, source } = setup()
    await store.init(source)
    expect(store.canGoPrevious).toBe(true)
    expect(store.canGoNext).toBe(true)

    await store.openDay('2026-01-05')
    expect(store.currentDay).toBe('2026-01-05')
    expect(source.lastBoardDay).toBe('2026-01-05')
    // 窗口外：两个方向都可用，且按 ±1 自由翻。
    expect(store.canGoPrevious).toBe(true)
    expect(store.canGoNext).toBe(true)
    await store.switchDay(-1)
    expect(store.currentDay).toBe('2026-01-04')
    await store.switchDay(1)
    expect(store.currentDay).toBe('2026-01-05')
  })

  it('openDay 非法日期忽略；回到今天附近仍保持三窗口边界', async () => {
    const { store, source } = setup()
    await store.init(source)
    await store.openDay('not-a-day')
    expect(store.currentDay).toBe(TEST_DAY)

    await store.openDay('2026-12-11')
    expect(store.currentDay).toBe('2026-12-11')
    expect(store.canGoNext).toBe(false)
    await store.openDay(TEST_DAY)
    expect(store.canGoNext).toBe(true)
    expect(store.canGoPrevious).toBe(true)
  })

  it('openDay 会关闭详情/本内视图，避免跨日残留', async () => {
    const { store, source } = setup()
    source.bookDetailResult = {
      book: {
        id: 'book-1',
        title: '本',
        bodyMd: '',
        version: 1,
        trayOrder: 1,
        dueDay: null,
        priority: 0,
        archived: false,
        childCount: 0,
        doneCount: 0,
        cancelledCount: 0,
        remainingCount: 0,
        estimateMinTotal: null,
        actualMinTotal: 0,
      },
      children: [],
    }
    await store.init(source)
    await store.openBook('book-1')
    expect(store.bookOpen).toBe(true)
    await store.openDay('2026-01-05')
    expect(store.bookOpen).toBe(false)
    expect(store.detailOpen).toBe(false)
  })
})
