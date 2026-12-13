import { describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

import { BoardDataError } from '../../src/renderer/data/errors'
import { BUSY_MESSAGE, useBoardStore } from '../../src/renderer/stores/board'
import type { BookDetailDto, ItemDto } from '../../src/shared/api'
import {
  FakeBoardSource,
  TEST_DAY,
  makeBookSummary,
  makeCard,
  makeChild,
  makeItem,
} from './testDoubles'

function setup(): { store: ReturnType<typeof useBoardStore>; source: FakeBoardSource } {
  setActivePinia(createPinia())
  const store = useBoardStore()
  const source = new FakeBoardSource()
  return { store, source }
}

function boardError(code: 'STALE_VERSION' | 'BUSY' | 'INVALID_INPUT', message: string): BoardDataError {
  return new BoardDataError({ code, message, retryable: code !== 'INVALID_INPUT' })
}

function makeBookDetail(children: ItemDto[]): BookDetailDto {
  return {
    book: makeBookSummary({
      title: '数学复习',
      version: 2,
      childCount: children.length,
      remainingCount: children.length,
    }),
    children,
  }
}

describe('board store：便签框合并与建本', () => {
  it('loadDay 合并单张便签与本，按 trayOrder 排序', async () => {
    const { store, source } = setup()
    source.tray = [
      makeItem({ id: 'plain-1', kind: 'plain', trayOrder: 1 }),
      makeItem({ id: 'task-1', kind: 'task', trayOrder: 3 }),
    ]
    source.bookTray = [makeBookSummary({ id: 'book-1', title: '数学复习', trayOrder: 2 })]
    await store.init(source)

    expect(store.trayEntries.map((entry) => (entry.kind === 'item' ? entry.item.id : entry.book.id))).toEqual([
      'plain-1',
      'book-1',
      'task-1',
    ])
    expect(store.books).toHaveLength(1)
  })

  it('createBook 调用 createBook 并刷新框，payload 形状正确', async () => {
    const { store, source } = setup()
    await store.init(source)
    const created = await store.createBook({
      title: '数学复习',
      bodyMd: '期末',
      dueDay: '2026-12-15',
      priority: 3,
      children: ['第一章', '第二章', '第三章'],
    })
    expect(created).toBe(true)
    expect(source.lastCreateBookInput).toEqual({
      title: '数学复习',
      bodyMd: '期末',
      dueDay: '2026-12-15',
      priority: 3,
      children: ['第一章', '第二章', '第三章'],
    })
    expect(store.books).toHaveLength(1)
    expect(store.books[0]?.title).toBe('数学复习')
    expect(store.books[0]?.childCount).toBe(3)
    expect(store.trayEntries.some((entry) => entry.kind === 'book')).toBe(true)
  })

  it('createBook 失败按错误码显示原因', async () => {
    const { store, source } = setup()
    await store.init(source)
    source.createBookImpl = async () => {
      throw boardError('BUSY', '数据库忙')
    }
    const created = await store.createBook({ title: '数学复习' })
    expect(created).toBe(false)
    expect(store.lastError).toBe(BUSY_MESSAGE)
  })
})

describe('board store：本内视图', () => {
  it('openBook 拉 book.detail；失败时错误就地显示', async () => {
    const { store, source } = setup()
    await store.init(source)
    source.bookDetailResult = makeBookDetail([
      makeChild({ id: 'c1', title: '第一章' }),
      makeChild({ id: 'c2', title: '第二章' }),
    ])
    await store.openBook('book-1')
    expect(store.bookOpen).toBe(true)
    expect(store.bookDetail?.children).toHaveLength(2)
    expect(source.calls.bookDetail).toBe(1)
    expect(store.bookError).toBeNull()

    source.bookDetailImpl = async () => {
      throw boardError('BUSY', '数据库忙')
    }
    await store.openBook('book-1')
    expect(store.bookError).toBe(BUSY_MESSAGE)
  })

  it('addBookChild 调 addChild 后重拉本详情', async () => {
    const { store, source } = setup()
    await store.init(source)
    source.bookDetailResult = makeBookDetail([makeChild({ id: 'c1', title: '第一章' })])
    await store.openBook('book-1')
    const added = await store.addBookChild('  第二章  ')
    expect(added).toBe(true)
    expect(source.lastAddChildInput).toEqual({ bookId: 'book-1', title: '第二章' })
    expect(store.bookDetail?.children.map((child) => child.title)).toEqual(['第一章', '第二章'])
    // open 一次 + add 后刷新一次。
    expect(source.calls.bookDetail).toBe(2)
  })

  it('addBookChild 空名称不调用数据源并给原因', async () => {
    const { store, source } = setup()
    await store.init(source)
    source.bookDetailResult = makeBookDetail([])
    await store.openBook('book-1')
    const added = await store.addBookChild('   ')
    expect(added).toBe(false)
    expect(source.calls.bookAddChild).toBe(0)
    expect(store.bookError).toBe('子任务名不能为空')
  })

  it('切换日期关闭本内视图', async () => {
    const { store, source } = setup()
    await store.init(source)
    source.bookDetailResult = makeBookDetail([])
    await store.openBook('book-1')
    await store.switchDay(-1)
    expect(store.bookOpen).toBe(false)
    expect(store.bookDetail).toBeNull()
  })
})

describe('board store：整本确认归档', () => {
  async function setupOpenBook(): Promise<{
    store: ReturnType<typeof useBoardStore>
    source: FakeBoardSource
  }> {
    const { store, source } = setup()
    await store.init(source)
    source.bookTray = [makeBookSummary({ title: '数学复习', trayOrder: 1, version: 2 })]
    source.bookDetailResult = makeBookDetail([makeChild({ id: 'c1', title: '第一章' })])
    await store.init(source)
    await store.openBook('book-1')
    return { store, source }
  }

  it('成功：回传用户看到的 remaining 与预期版本，归档后本从框移除并关闭视图', async () => {
    const { store, source } = await setupOpenBook()
    const archived = await store.confirmBookDone(1)
    expect(archived).toBe(true)
    expect(source.lastConfirmBookDoneInput).toEqual({
      bookId: 'book-1',
      expectedVersion: 2,
      confirmedRemaining: 1,
    })
    expect(store.bookOpen).toBe(false)
    expect(store.books).toHaveLength(0)
  })

  it('STALE_VERSION：提示「已刷新」、重拉本详情、不静默归档', async () => {
    const { store, source } = await setupOpenBook()
    source.confirmBookDoneImpl = async () => {
      throw boardError('STALE_VERSION', '本的完成情况已变化，请刷新后重试')
    }
    const archived = await store.confirmBookDone(1)
    expect(archived).toBe(false)
    expect(store.bookError).toBe('本的完成情况已变化，已刷新')
    expect(store.bookOpen).toBe(true)
    // open 一次 + STALE 后刷新一次。
    expect(source.calls.bookDetail).toBe(2)
  })

  it('其它错误就地显示可读原因，本仍在框内', async () => {
    const { store, source } = await setupOpenBook()
    source.confirmBookDoneImpl = async () => {
      throw boardError('INVALID_INPUT', '本已归档，无需重复确认')
    }
    const archived = await store.confirmBookDone(1)
    expect(archived).toBe(false)
    expect(store.bookError).toBe('本已归档，无需重复确认')
    expect(store.bookOpen).toBe(true)
    expect(store.books).toHaveLength(1)
  })
})

describe('board store：子任务上板与收纳', () => {
  it('子任务放入后本地卡片带真实本名（parentTitle）', async () => {
    const { store, source } = setup()
    source.bookTray = [makeBookSummary({ id: 'book-1', title: '数学复习', trayOrder: 1 })]
    await store.init(source)
    const child = makeChild({ id: 'c1', title: '第一章', parentId: 'book-1' })
    const placed = await store.placeCard(child, { x: 0.2, y: 0.2 }, { w: 0.2, h: 0.25 })
    expect(placed).toBe(true)
    expect(store.itemFor('c1')?.parentTitle).toBe('数学复习')
    expect(store.itemFor('c1')?.statusOnDay).toBe('pending')
    expect(store.cards).toHaveLength(1)
  })

  it('本内叠层不重复显示已取出到板上的子任务；收纳后回到叠层', async () => {
    const { store, source } = setup()
    const c1 = makeChild({ id: 'c1', title: '第一章' })
    const c2 = makeChild({ id: 'c2', title: '第二章' })
    source.bookDetailResult = makeBookDetail([c1, c2])
    source.placeImpl = async (itemId) => makeCard({ id: 'card-c1', itemId })
    await store.init(source)
    await store.openBook('book-1')
    expect(store.bookChildren.map((child) => child.id)).toEqual(['c1', 'c2'])

    // 把 c1 放上当前板：叠层只剩 c2（取出后不在本内重复出现）。
    await store.placeCard(c1, { x: 0.2, y: 0.2 }, { w: 0.2, h: 0.25 })
    expect(store.cards.map((card) => card.itemId)).toEqual(['c1'])
    expect(store.bookChildren.map((child) => child.id)).toEqual(['c2'])

    // 拖回框图标收纳后，子任务回到本内叠层。
    await store.recycleCard(store.cards[0])
    expect(store.cards).toHaveLength(0)
    expect(store.bookChildren.map((child) => child.id)).toEqual(['c1', 'c2'])
  })

  it('取消拖放（Esc 路径）：不产生 place，框恢复展开、本内状态不变', async () => {
    const { store, source } = setup()
    await store.init(source)
    const child = makeChild({ id: 'c1', title: '第一章' })
    store.toggleTray()
    expect(store.showTray).toBe(true)

    store.beginDrag({
      kind: 'tray',
      item: child,
      card: null,
      sizePx: { width: 240, height: 168 },
      pointer: { x: 100, y: 100 },
      grab: { x: 20, y: 20 },
      drop: null,
      overTray: false,
      overDock: false,
    })
    expect(store.showTray).toBe(false)
    store.endDrag()
    expect(store.showTray).toBe(true)
    expect(source.calls.place).toBe(0)
    expect(store.cards).toHaveLength(0)
  })

  it('子任务拖回框只调用 remove，不平铺显示（回本）', async () => {
    const { store, source } = setup()
    const child = makeChild({ id: 'c1', title: '第一章', parentId: 'book-1' })
    source.board = {
      day: TEST_DAY,
      cards: [makeCard({ id: 'card-c1', itemId: 'c1' })],
      itemsById: {
        c1: {
          ...child,
          statusOnDay: 'pending',
          statusChangeDay: null,
          parentTitle: '数学复习',
          repeatLabel: null,
        },
      },
    }
    await store.init(source)
    expect(store.cards).toHaveLength(1)

    const recycled = await store.recycleCard(store.cards[0])
    expect(recycled).toBe(true)
    expect(source.calls.remove).toBe(1)
    expect(store.cards).toHaveLength(0)
    // 子任务不属于平铺区。
    expect(store.trayEntries.some((entry) => entry.kind === 'item' && entry.item.id === 'c1')).toBe(
      false,
    )
  })
})

describe('board store：详情面板的本名回退', () => {
  it('本不在框内时，从已打开的本详情取 parentTitle', async () => {
    const { store, source } = setup()
    const child = makeChild({ id: 'c1', title: '第一章', parentId: 'book-1' })
    source.board = {
      day: TEST_DAY,
      cards: [makeCard({ id: 'card-c1', itemId: 'c1' })],
      itemsById: {},
    }
    source.detailResult = {
      item: child,
      changes: [],
      workLogs: [],
      totals: {
        actualMin: 0,
        workLogCount: 0,
        // 值 = 0；为什么暂不完整：本用例只测 parentTitle，未涉及 plan_block；
        // 谁替换：P2v 需要已安排时长断言时显式给值，删除本占位（p0ac 兼容补丁）。
        plannedMin: 0,
      },
      // 值 = 空数组；为什么暂不完整：本用例只测 parentTitle，未涉及弹性块；
      // 谁替换：P2v 需要 blocks 样本时显式传入，删除本占位（p0ac 兼容补丁）。
      plannedBlocks: [],
    }
    await store.init(source)
    source.bookDetailResult = makeBookDetail([child])
    await store.openBook('book-1')
    await store.openDetail('c1')

    expect(store.detailItem?.parentTitle).toBe('数学复习')
  })
})
