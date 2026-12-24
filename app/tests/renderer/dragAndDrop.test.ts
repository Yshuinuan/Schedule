import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

import { useCardDrag, type DragGeometry } from '../../src/renderer/composables/useCardDrag'
import type { BoardDataSource } from '../../src/renderer/data/BoardDataSource'
import { createMemoryDataSource } from '../../src/renderer/data/memoryDataSource'
import { useBoardStore } from '../../src/renderer/stores/board'

const TODAY = '2026-12-10'
// jsdom 没有真实布局：注入固定矩形，与 1000×600 的板对应。
const BOARD = { left: 100, top: 100, width: 1000, height: 600 }
const TRAY = { left: 160, top: 550, width: 36, height: 36 }
const DOCK = { left: 110, top: 550, width: 120, height: 36 }
const GEOMETRY: DragGeometry = {
  boardRect: () => BOARD,
  trayTargetRect: () => TRAY,
  dockRect: () => DOCK,
}

interface CallCounts {
  create: number
  listTray: number
  getBoard: number
  place: number
  move: number
  remove: number
}

function countingSource(source: BoardDataSource): { counts: CallCounts; source: BoardDataSource } {
  const counts: CallCounts = { create: 0, listTray: 0, getBoard: 0, place: 0, move: 0, remove: 0 }
  const wrapped: BoardDataSource = {
    today: () => source.today(),
    createPlainNote: (input) => {
      counts.create += 1
      return source.createPlainNote(input)
    },
    createTask: (input) => source.createTask(input),
    listTray: (day) => {
      counts.listTray += 1
      return source.listTray(day)
    },
    getBoard: (day) => {
      counts.getBoard += 1
      return source.getBoard(day)
    },
    place: (input) => {
      counts.place += 1
      return source.place(input)
    },
    move: (input) => {
      counts.move += 1
      return source.move(input)
    },
    resizeCard: (input) => source.resizeCard(input),
    remove: (input) => {
      counts.remove += 1
      return source.remove(input)
    },
    transition: (input) => source.transition(input),
    record: (input) => source.record(input),
    detail: (itemId) => source.detail(itemId),
    updateContent: (input) => source.updateContent(input),
    updateDeadline: (input) => source.updateDeadline(input),
    createBook: (input) => source.createBook(input),
    addBookChild: (input) => source.addBookChild(input),
    listBookTray: () => source.listBookTray(),
    bookDetail: (bookId) => source.bookDetail(bookId),
    confirmBookDone: (input) => source.confirmBookDone(input),
    updateTaskRule: input => source.updateTaskRule(input),
    createRepeat: (input) => source.createRepeat(input),
    skipRepeat: (input) => source.skipRepeat(input),
    listArchived: () => source.listArchived(),
    restore: (input) => source.restore(input),
    delete: (input) => source.delete(input),
    documentCreate: (input) => source.documentCreate(input),
    documentSave: (input) => source.documentSave(input),
    documentDetail: (docId) => source.documentDetail(docId),
    documentArchive: (input) => source.documentArchive(input),
    placeDocument: (input) => source.placeDocument(input),
    removeDocument: (input) => source.removeDocument(input),
  }
  return { counts, source: wrapped }
}

function pointerEvent(type: string, x: number, y: number): PointerEvent {
  // jsdom 没有 PointerEvent 构造器；用 MouseEvent 顶替并收窄到 PointerEvent（实现只读 clientX/Y/button）。
  return new MouseEvent(type, {
    clientX: x,
    clientY: y,
    button: 0,
    bubbles: true,
  }) as unknown as PointerEvent
}

const tick = (): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, 0)
  })

async function setup() {
  localStorage.clear()
  setActivePinia(createPinia())
  const store = useBoardStore()
  const { counts, source } = countingSource(
    createMemoryDataSource({ storage: null, today: () => TODAY }),
  )
  await store.init(source)
  const drag = useCardDrag({ geometry: GEOMETRY })
  return { store, counts, drag }
}

async function setupWithCard() {
  const context = await setup()
  await context.store.createPlainNote('拖拽提交测试')
  await context.store.placeCard(
    context.store.trayList[0],
    { x: 0.2, y: 0.2 },
    { w: 0.24, h: 0.28 },
  )
  context.counts.place = 0
  context.counts.move = 0
  context.counts.remove = 0
  const card = { ...context.store.cards[0] }
  return { ...context, card }
}

beforeEach(() => {
  localStorage.clear()
})

describe('单击（未达位移阈值）不产生写操作', () => {
  it('单击便签框条目不会把便签放到板角', async () => {
    const { store, counts, drag } = await setup()
    await store.createPlainNote('误点')
    store.openTray()
    const item = store.trayList[0]

    drag.startTrayDrag(item, pointerEvent('pointerdown', 400, 300))
    window.dispatchEvent(pointerEvent('pointerup', 400, 300))
    await tick()

    expect(counts.place).toBe(0)
    expect(store.cards).toHaveLength(0)
    expect(store.trayList.map((entry) => entry.id)).toEqual([item.id])
    expect(store.showTray).toBe(true)
  })

  it('单击板上便签不会提交移动（版本不变）', async () => {
    const { store, counts, drag, card } = await setupWithCard()
    const startX = 100 + card.x * BOARD.width
    const startY = 100 + card.y * BOARD.height

    drag.startCardDrag(card, pointerEvent('pointerdown', startX + 20, startY + 20))
    window.dispatchEvent(pointerEvent('pointerup', startX + 21, startY + 21))
    await tick()

    expect(counts.move).toBe(0)
    expect(store.cards[0].x).toBe(0.2)
    expect(store.cards[0].y).toBe(0.2)
    expect(store.cards[0].version).toBe(card.version)
  })
})

describe('框 → 板拖放', () => {
  it('拖动中框自动收起；Esc 取消不调用数据源、便签回框', async () => {
    const { store, counts, drag } = await setup()
    await store.createPlainNote('取消')
    store.openTray()
    const item = store.trayList[0]
    expect(store.showTray).toBe(true)

    drag.startTrayDrag(item, pointerEvent('pointerdown', 300, 300))
    expect(store.dragState?.kind).toBe('tray')
    expect(store.showTray).toBe(false)

    window.dispatchEvent(pointerEvent('pointermove', 500, 400))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))

    expect(store.dragState).toBeNull()
    expect(counts.place).toBe(0)
    expect(store.cards).toHaveLength(0)
    expect(store.trayList.map((entry) => entry.id)).toEqual([item.id])
    expect(store.showTray).toBe(true)
  })

  it('松手落在板上提交一次，便签留在落点、框重新展开', async () => {
    const { store, counts, drag } = await setup()
    await store.createPlainNote('落点')
    store.openTray()
    const item = store.trayList[0]

    drag.startTrayDrag(item, pointerEvent('pointerdown', 400, 300))
    window.dispatchEvent(pointerEvent('pointermove', 500, 400))
    window.dispatchEvent(pointerEvent('pointermove', 520, 420))
    expect(counts.place).toBe(0)

    window.dispatchEvent(pointerEvent('pointerup', 520, 420))
    await tick()

    expect(counts.place).toBe(1)
    expect(store.cards).toHaveLength(1)
    const card = store.cards[0]
    // 指针 - 卡片半径(120,84) - 板偏移，再换算成相对坐标。
    expect(card.x).toBeCloseTo(0.3, 5)
    expect(card.y).toBeCloseTo(0.3933, 3)
    expect(store.trayList).toHaveLength(0)
    expect(store.trayOpen).toBe(true)
    expect(store.showTray).toBe(true)
  })

  it('落在板外或工具组上取消，不调用数据源', async () => {
    const { store, counts, drag } = await setup()
    await store.createPlainNote('板外')
    store.openTray()
    const item = store.trayList[0]

    drag.startTrayDrag(item, pointerEvent('pointerdown', 300, 300))
    window.dispatchEvent(pointerEvent('pointermove', 50, 50))
    window.dispatchEvent(pointerEvent('pointerup', 50, 50))
    await tick()
    expect(counts.place).toBe(0)
    expect(store.trayList.map((entry) => entry.id)).toEqual([item.id])

    // 落在工具组（非便签框图标）上也是取消。
    drag.startTrayDrag(item, pointerEvent('pointerdown', 300, 300))
    window.dispatchEvent(pointerEvent('pointermove', 130, 560))
    window.dispatchEvent(pointerEvent('pointerup', 130, 560))
    await tick()
    expect(counts.place).toBe(0)
    expect(store.cards).toHaveLength(0)
    expect(store.trayList.map((entry) => entry.id)).toEqual([item.id])
  })
})

describe('板内拖动', () => {
  it('拖动中只更新临时变换，松手只提交一次最终坐标', async () => {
    const { store, counts, drag, card } = await setupWithCard()
    const startX = 100 + card.x * BOARD.width
    const startY = 100 + card.y * BOARD.height

    drag.startCardDrag(card, pointerEvent('pointerdown', startX + 20, startY + 20))
    expect(store.dragState?.kind).toBe('board')

    window.dispatchEvent(pointerEvent('pointermove', 600, 500))
    window.dispatchEvent(pointerEvent('pointermove', 700, 520))
    expect(counts.move).toBe(0)
    expect(store.cards[0].x).toBe(0.2)
    expect(store.cards[0].y).toBe(0.2)

    window.dispatchEvent(pointerEvent('pointerup', 700, 520))
    await tick()
    expect(counts.move).toBe(1)
    expect(store.cards[0].x).toBeCloseTo(0.58, 5)
    expect(store.cards[0].y).toBeCloseTo(0.6667, 3)
  })

  it('拖动中 Esc 取消：回原位、不调用数据源', async () => {
    const { store, counts, drag, card } = await setupWithCard()
    const startX = 100 + card.x * BOARD.width
    const startY = 100 + card.y * BOARD.height

    drag.startCardDrag(card, pointerEvent('pointerdown', startX + 20, startY + 20))
    window.dispatchEvent(pointerEvent('pointermove', 600, 500))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await tick()

    expect(store.dragState).toBeNull()
    expect(counts.move).toBe(0)
    expect(store.cards[0].x).toBe(0.2)
    expect(store.cards[0].y).toBe(0.2)
  })

  it('拖到左下便签框图标松手：从板上移除并回到框', async () => {
    const { store, counts, drag, card } = await setupWithCard()
    const startX = 100 + card.x * BOARD.width
    const startY = 100 + card.y * BOARD.height

    drag.startCardDrag(card, pointerEvent('pointerdown', startX + 20, startY + 20))
    window.dispatchEvent(pointerEvent('pointermove', 178, 568))
    expect(store.dragState?.overTray).toBe(true)
    window.dispatchEvent(pointerEvent('pointerup', 178, 568))
    expect(drag.returning.has(card.id)).toBe(true)
    await tick()

    expect(drag.returning.has(card.id)).toBe(false)
    expect(counts.remove).toBe(1)
    expect(counts.move).toBe(0)
    expect(store.cards).toHaveLength(0)
    expect(store.trayList.map((entry) => entry.id)).toEqual([card.itemId])
  })

  it('板外松手取消，不移动卡片', async () => {
    const { store, counts, drag, card } = await setupWithCard()
    const startX = 100 + card.x * BOARD.width
    const startY = 100 + card.y * BOARD.height

    drag.startCardDrag(card, pointerEvent('pointerdown', startX + 20, startY + 20))
    window.dispatchEvent(pointerEvent('pointermove', 20, 20))
    window.dispatchEvent(pointerEvent('pointerup', 20, 20))
    await tick()

    expect(counts.move).toBe(0)
    expect(store.cards[0].x).toBe(0.2)
    expect(store.cards[0].y).toBe(0.2)
  })
})
