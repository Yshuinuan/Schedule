import { describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

import { BoardDataError } from '../../src/renderer/data/errors'
import { useBoardStore } from '../../src/renderer/stores/board'
import {
  FakeBoardSource,
  TEST_DAY,
  makeBoardItemOnDay,
  makeCard,
  makeItem,
} from './testDoubles'

async function setup() {
  setActivePinia(createPinia())
  const store = useBoardStore()
  const source = new FakeBoardSource()
  const item = makeBoardItemOnDay(makeItem({ id: 'item-1' }), TEST_DAY, 'pending')
  const card = makeCard({ id: 'card-1', itemId: 'item-1', x: 0.2, y: 0.3, w: 0.2, h: 0.25 })
  source.board = { day: TEST_DAY, cards: [card], itemsById: { 'item-1': item } }
  await store.init(source)
  return { store, source, card }
}

describe('board store：卡片缩放', () => {
  it('松手带 expectedVersion 提交 w/h；坐标不变，以服务端返回为准', async () => {
    const { store, source, card } = await setup()
    // 服务端夹紧到板内：只改 w/h，x/y 原样返回。
    source.resizeCardImpl = async (input) =>
      makeCard({
        id: input.cardId,
        itemId: 'item-1',
        x: 0.2,
        y: 0.3,
        w: 0.35,
        h: 0.4,
        version: input.expectedVersion + 1,
      })
    expect(await store.resizeCard(card, { w: 0.9, h: 0.9 })).toBe(true)
    expect(source.lastResizeCardInput).toEqual({
      cardId: 'card-1',
      w: 0.9,
      h: 0.9,
      expectedVersion: 1,
    })
    const updated = store.cards[0]
    expect(updated?.w).toBe(0.35)
    expect(updated?.h).toBe(0.4)
    expect(updated?.x).toBe(0.2)
    expect(updated?.y).toBe(0.3)
    expect(updated?.version).toBe(2)
  })

  it('STALE_VERSION 提示并刷新板，不保留本地尺寸', async () => {
    const { store, source, card } = await setup()
    source.resizeCardImpl = async () => {
      throw new BoardDataError({
        code: 'STALE_VERSION',
        message: '卡片已在别处更新',
        retryable: false,
        conflict: { ...card, x: 0.2, y: 0.3, w: 0.2, h: 0.25, version: 5 },
      })
    }
    expect(await store.resizeCard(card, { w: 0.9, h: 0.9 })).toBe(false)
    expect(store.lastError).toContain('已刷新')
    expect(source.calls.getBoard).toBe(2)
    expect(store.cards[0]?.w).toBe(0.2)
    expect(store.cards[0]?.x).toBe(0.2)
  })

  it('其它失败滚回原尺寸并显示原因', async () => {
    const { store, source, card } = await setup()
    source.resizeCardImpl = async () => {
      throw new Error('尺寸不合法')
    }
    expect(await store.resizeCard(card, { w: 0.9, h: 0.9 })).toBe(false)
    expect(store.lastError).toBe('尺寸不合法')
    expect(store.cards[0]?.w).toBe(0.2)
  })
})
