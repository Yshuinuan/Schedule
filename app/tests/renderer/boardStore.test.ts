import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

import type { BoardDataSource } from '../../src/renderer/data/BoardDataSource'
import { createMemoryDataSource } from '../../src/renderer/data/memoryDataSource'
import { useBoardStore } from '../../src/renderer/stores/board'
import { FakeBoardSource } from './testDoubles'

const TODAY = '2026-12-10'
const YESTERDAY = '2026-12-09'
const TOMORROW = '2026-12-11'

function makeStore(today = TODAY) {
  setActivePinia(createPinia())
  const store = useBoardStore()
  const source = createMemoryDataSource({ storage: null, today: () => today })
  return { store, source }
}

beforeEach(() => {
  localStorage.clear()
})

describe('board store：加载与新建', () => {
  it('开着应用跨日：原板同时看到旧卡和回框任务，子任务次日从原本取用', async () => {
    let day = YESTERDAY
    const { store } = makeStore()
    const source = createMemoryDataSource({ storage: null, today: () => day })
    await store.init(source)
    await store.createTask({ title: '报告', dueDay: TOMORROW }, { x: .42, y: .31 })
    const original = { ...store.cards[0] }
    const id = original.itemId!
    const book = await source.createBook({ title: '作业', children: ['第一题'] })
    const [child] = (await source.bookDetail(book.id)).children
    await store.placeCard(child, { x: .1, y: .2 }, { w: .2, h: .2 })
    day = TODAY
    await store.syncToday()
    expect(store.currentDay).toBe(YESTERDAY)
    expect(store.today).toBe(TODAY)
    expect(store.cards[0]).toEqual(original)
    expect(store.cards[1].itemId).toBe(child.id)
    expect(store.trayList).toMatchObject([{ id, returnedFromDay: YESTERDAY }])
    await store.switchDay(1)
    expect(store.cards).toHaveLength(0)
    await store.openBook(book.id)
    expect(store.bookChildren.map(row => row.id)).toEqual([child.id])
    store.closeBook()
    await store.placeCard(store.trayList[0], { x: .5, y: .25 }, { w: .3, h: .3 })
    expect(store.trayList).toHaveLength(0)
    await store.openDetail(id)
    expect(await store.transitionTask('in_progress')).toBe(true)
    day = TOMORROW
    await store.syncToday()
    await store.openDay(YESTERDAY)
    expect(store.itemFor(id)?.statusOnDay).toBe('pending')
    expect(store.trayList).toMatchObject([{ id, status: 'in_progress', returnedFromDay: TODAY }])
    expect(store.cards[0]).toEqual(original)
    await store.openDay(TODAY)
    expect(store.itemFor(id)?.statusOnDay).toBe('in_progress')
    expect(store.cards).toMatchObject([{ itemId: id, x: .5 }])
    expect(await store.deleteTrayItem(store.trayList[0])).toBe(true)
    expect(store.cards).toHaveLength(0)
    expect(store.trayList).toHaveLength(0)
  })

  it('当日任务直接落板，部分完成可以累计投入，修改优先级保留期限', async () => {
    const { store, source } = makeStore()
    await store.init(source)
    await store.createTask({ title: '新建任务', dueDay: TODAY }, { x: .4, y: .3 })
    expect(store.trayList).toHaveLength(0)
    expect(store.cards[0]).toMatchObject({ x: .4, y: .3 })
    const itemId = store.cards[0].itemId!
    await store.openDetail(itemId)
    expect(await store.transitionTask('in_progress')).toBe(true)
    expect(await store.recordWork({ itemId, workDay: TODAY, minutes: 25 })).toBe(true)
    expect(await store.recordWork({ itemId, workDay: TODAY, minutes: 15 })).toBe(true)
    expect(store.workByItem[itemId].actualMin).toBe(40)
    expect(await store.updateDeadline(TODAY, 3)).toBe(true)
    expect(store.itemFor(itemId)).toMatchObject({ priority: 3, dueDay: TODAY, statusOnDay: 'in_progress' })
    expect(await store.transitionTask('done')).toBe(true)
    expect(await store.recordWork({ itemId, workDay: TODAY, outcome: '总结' })).toBe(true)
    expect(store.workByItem[itemId]).toMatchObject({ actualMin: 40, workLogCount: 3 })
  })

  it('init 取今日日期并加载板与框', async () => {
    const { store, source } = makeStore()
    await store.init(source)
    expect(store.today).toBe(TODAY)
    expect(store.currentDay).toBe(TODAY)
    expect(store.ready).toBe(true)
    expect(store.loading).toBe(false)
    expect(store.cards).toEqual([])
    expect(store.trayList).toEqual([])
  })

  it('创建后进入便签框，正文可用于渲染', async () => {
    const { store, source } = makeStore()
    await store.init(source)
    const created = await store.createPlainNote('# 今日重点\n- 复习')
    expect(created).toBe(true)
    expect(store.trayList).toHaveLength(1)
    const item = store.trayList[0]
    expect(store.itemFor(item.id)?.bodyMd).toBe('# 今日重点\n- 复习')
    expect(store.lastError).toBeNull()
  })

  it('空正文不调用数据源、给出原因', async () => {
    const { store, source } = makeStore()
    let createCalls = 0
    const originalCreate = source.createPlainNote.bind(source)
    source.createPlainNote = (input) => {
      createCalls += 1
      return originalCreate(input)
    }
    await store.init(source)
    const created = await store.createPlainNote('   ')
    expect(created).toBe(false)
    expect(createCalls).toBe(0)
    expect(store.lastError).toContain('正文不能为空')
    expect(store.trayList).toHaveLength(0)
  })

  it('init 失败时保留错误原因，不卡在 loading', async () => {
    const { store } = makeStore()
    const broken: BoardDataSource = {
      ...createMemoryDataSource({ storage: null }),
      today: async () => {
        throw new Error('读取失败')
      },
    }
    await store.init(broken)
    expect(store.lastError).toBe('读取失败')
    expect(store.ready).toBe(true)
    expect(store.loading).toBe(false)
  })
})

describe('board store：放置、移动、收纳', () => {
  it('从框放置后卡在板上、框自动展开', async () => {
    const { store, source } = makeStore()
    await store.init(source)
    await store.createPlainNote('放置')
    const item = store.trayList[0]
    const placed = await store.placeCard(item, { x: 0.2, y: 0.3 }, { w: 0.24, h: 0.28 })
    expect(placed).toBe(true)
    expect(store.cards).toHaveLength(1)
    expect(store.cards[0].itemId).toBe(item.id)
    expect(store.cards[0].x).toBe(0.2)
    expect(store.cards[0].y).toBe(0.3)
    expect(store.trayList).toHaveLength(0)
    expect(store.trayOpen).toBe(true)
    expect(store.showTray).toBe(true)
    expect(store.itemFor(item.id)?.bodyMd).toBe('放置')
  })

  it('移动成功更新坐标与版本', async () => {
    const { store, source } = makeStore()
    await store.init(source)
    await store.createPlainNote('移动')
    await store.placeCard(store.trayList[0], { x: 0.2, y: 0.2 }, { w: 0.24, h: 0.28 })
    const card = store.cards[0]
    const moved = await store.moveCard(card, { x: 0.5, y: 0.1 })
    expect(moved).toBe(true)
    expect(store.cards[0].x).toBe(0.5)
    expect(store.cards[0].y).toBe(0.1)
    expect(store.cards[0].version).toBe(card.version + 1)
  })

  it('移动失败保留原位置并就地显示原因', async () => {
    const { store, source } = makeStore()
    await store.init(source)
    await store.createPlainNote('失败')
    await store.placeCard(store.trayList[0], { x: 0.2, y: 0.2 }, { w: 0.24, h: 0.28 })
    const before = { ...store.cards[0] }
    source.move = async () => {
      throw new Error('保存失败：磁盘不可写')
    }
    const moved = await store.moveCard(store.cards[0], { x: 0.7, y: 0.6 })
    expect(moved).toBe(false)
    expect(store.lastError).toBe('保存失败：磁盘不可写')
    expect(store.cards[0].x).toBe(before.x)
    expect(store.cards[0].y).toBe(before.y)
    expect(store.cards[0].version).toBe(before.version)
    expect(store.saving).toBe(false)
  })

  it('放置失败时事项留在框内', async () => {
    const { store, source } = makeStore()
    await store.init(source)
    await store.createPlainNote('放置失败')
    const item = store.trayList[0]
    source.place = async () => {
      throw new Error('保存失败：无法写入')
    }
    const placed = await store.placeCard(item, { x: 0.2, y: 0.2 }, { w: 0.24, h: 0.28 })
    expect(placed).toBe(false)
    expect(store.cards).toHaveLength(0)
    expect(store.trayList.map((entry) => entry.id)).toEqual([item.id])
    expect(store.lastError).toBe('保存失败：无法写入')
  })

  it('收纳后卡片离开板面并回框末位', async () => {
    const { store, source } = makeStore()
    await store.init(source)
    await store.createPlainNote('A')
    await store.createPlainNote('B')
    const [itemA, itemB] = store.trayList
    await store.placeCard(itemA, { x: 0.2, y: 0.2 }, { w: 0.24, h: 0.28 })
    await store.recycleCard(store.cards[0])
    expect(store.cards).toHaveLength(0)
    expect(store.trayList.map((entry) => entry.id)).toEqual([itemB.id, itemA.id])
  })
})

describe('board store：独立任务（与普通便签两条创建路径不串）', () => {
  it('createTask 入框并带全部任务属性', async () => {
    const { store, source } = makeStore()
    await store.init(source)
    const created = await store.createTask({
      title: '  整理错题  ',
      bodyMd: '# 第一章',
      dueDay: '2026-12-15',
      priority: 3,
      estimateMin: 120,
    })
    expect(created).toBe(true)
    expect(store.lastError).toBeNull()
    expect(store.trayList).toHaveLength(1)
    expect(store.trayList[0]).toMatchObject({
      kind: 'task',
      title: '整理错题',
      bodyMd: '# 第一章',
      dueDay: '2026-12-15',
      priority: 3,
      estimateMin: 120,
    })
    expect(store.itemFor(store.trayList[0].id)?.kind).toBe('task')
  })

  it('普通便签仍走 createPlainNote，不产生 kind=task 或任务属性', async () => {
    const { store, source } = makeStore()
    await store.init(source)
    await store.createPlainNote('普通正文')
    expect(store.trayList).toHaveLength(1)
    expect(store.trayList[0]).toMatchObject({
      kind: 'plain',
      dueDay: null,
      priority: 0,
      estimateMin: null,
    })
  })

  it('mock 数据源断言 createTask payload 形状，且只调用 createTask', async () => {
    setActivePinia(createPinia())
    const store = useBoardStore()
    const source = new FakeBoardSource()
    await store.init(source)
    const payload = {
      title: '整理 Java 错题',
      bodyMd: '第一章',
      dueDay: '2026-12-15',
      priority: 3,
      estimateMin: 120,
    }
    const created = await store.createTask(payload)
    expect(created).toBe(true)
    expect(source.calls.createTask).toBe(1)
    expect(source.calls.createPlainNote).toBe(0)
    expect(source.lastCreateTaskInput).toEqual(payload)
  })

  it('普通便签路径不调用 createTask', async () => {
    setActivePinia(createPinia())
    const store = useBoardStore()
    const source = new FakeBoardSource()
    await store.init(source)
    await store.createPlainNote('普通')
    expect(source.calls.createPlainNote).toBe(1)
    expect(source.calls.createTask).toBe(0)
  })

  it('空任务名不调用数据源、给出原因', async () => {
    const { store, source } = makeStore()
    let calls = 0
    const originalCreateTask = source.createTask.bind(source)
    source.createTask = (input) => {
      calls += 1
      return originalCreateTask(input)
    }
    await store.init(source)
    const created = await store.createTask({ title: '   ' })
    expect(created).toBe(false)
    expect(calls).toBe(0)
    expect(store.lastError).toContain('任务名不能为空')
    expect(store.trayList).toHaveLength(0)
  })
})

describe('board store：日期切换（昨日/今日/明日，板面独立）', () => {
  it('三日各自独立，边界上不再切换', async () => {
    const { store, source } = makeStore()
    await store.init(source)
    await store.createPlainNote('今日卡')
    const item = store.trayList[0]
    await store.placeCard(item, { x: 0.2, y: 0.2 }, { w: 0.24, h: 0.28 })
    expect(store.cards).toHaveLength(1)

    await store.switchDay(-1)
    expect(store.currentDay).toBe(YESTERDAY)
    expect(store.cards).toHaveLength(0)
    expect(store.trayList).toEqual([])
    expect(store.canGoPrevious).toBe(false)
    expect(store.canGoNext).toBe(true)

    await store.switchDay(-1)
    expect(store.currentDay).toBe(YESTERDAY)

    await store.switchDay(1)
    expect(store.currentDay).toBe(TODAY)
    expect(store.cards).toHaveLength(1)

    await store.switchDay(1)
    expect(store.currentDay).toBe(TOMORROW)
    expect(store.cards).toHaveLength(0)
    expect(store.canGoNext).toBe(false)

    await store.switchDay(1)
    expect(store.currentDay).toBe(TOMORROW)

    await store.switchDay(-1)
    expect(store.currentDay).toBe(TODAY)
    expect(store.cards).toHaveLength(1)
  })

  it('切换日期的三角文本日期跟随 currentDay 变化', async () => {
    const { store, source } = makeStore()
    await store.init(source)
    await store.switchDay(-1)
    expect(store.currentDay).toBe(YESTERDAY)
    await store.switchDay(1)
    expect(store.currentDay).toBe(TODAY)
  })
})
