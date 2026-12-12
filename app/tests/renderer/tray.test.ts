import { describe, expect, it } from 'vitest'

import type { BoardCardDto, ItemDto } from '../../src/shared/api'
import { filterTrayItems, sortTrayItems } from '../../src/renderer/lib/tray'

function makeItem(id: string, trayOrder: number): ItemDto {
  return {
    id,
    kind: 'plain',
    title: id,
    bodyMd: id,
    version: 1,
    originDay: '2026-12-10',
    dueDay: null,
    priority: 0,
    estimateMin: null,
    status: 'pending',
    archived: false,
    trayOrder,
    parentId: null,
    seriesId: null,
    returnedFromDay: null,
  }
}

function makeCard(id: string, itemId: string, zOrder: number): BoardCardDto {
  return {
    id,
    boardDay: '2026-12-10',
    itemId,
    // 值 = null（本测试只建事项卡）；P2m 的文档卡用例需显式 docId（p0q 兼容补丁）。
    docId: null,
    x: 0.1,
    y: 0.1,
    w: 0.24,
    h: 0.28,
    zOrder,
    version: 1,
  }
}

describe('便签框排序', () => {
  it('按 trayOrder 升序，同值按 id', () => {
    const itemC = makeItem('c', 2)
    const itemA = makeItem('a', 1)
    const itemB = makeItem('b', 2)
    expect(sortTrayItems([itemC, itemA, itemB]).map((item) => item.id)).toEqual(['a', 'b', 'c'])
  })

  it('不修改入参数组', () => {
    const input = [makeItem('b', 2), makeItem('a', 1)]
    sortTrayItems(input)
    expect(input.map((item) => item.id)).toEqual(['b', 'a'])
  })
})

describe('便签框过滤（已在板上的项不出现）', () => {
  it('排除当日已放置的事项，保留其余并按 trayOrder 排序', () => {
    const placed = makeItem('placed', 3)
    const first = makeItem('first', 1)
    const second = makeItem('second', 2)
    const cards = [makeCard('card-1', placed.id, 1)]
    expect(filterTrayItems([placed, second, first], cards).map((item) => item.id)).toEqual([
      'first',
      'second',
    ])
  })

  it('空板时全部保留', () => {
    expect(filterTrayItems([makeItem('a', 1)], []).map((item) => item.id)).toEqual(['a'])
  })

  it('卡片列表里的其他事项不影响', () => {
    const item = makeItem('a', 1)
    expect(filterTrayItems([item], [makeCard('card-x', 'other', 1)])).toHaveLength(1)
  })
})
