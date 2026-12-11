import { describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

import { BoardDataError } from '../../src/renderer/data/errors'
import { BUSY_MESSAGE, useBoardStore } from '../../src/renderer/stores/board'
import type { BoardItemDto, CreateRepeatInput } from '../../src/shared/api'
import { FakeBoardSource, TEST_DAY, makeBoardItem, makeCard, makeItem } from './testDoubles'

function setup(): { store: ReturnType<typeof useBoardStore>; source: FakeBoardSource } {
  setActivePinia(createPinia())
  const store = useBoardStore()
  const source = new FakeBoardSource()
  return { store, source }
}

function boardError(code: 'BUSY' | 'INVALID_INPUT', message: string): BoardDataError {
  return new BoardDataError({ code, message, retryable: code !== 'INVALID_INPUT' })
}

function dailyInput(overrides: Partial<CreateRepeatInput> = {}): CreateRepeatInput {
  return {
    title: '整理错题',
    bodyMd: '每天 10 分钟',
    priority: 2,
    estimateMin: 15,
    rule: {
      startDay: TEST_DAY,
      untilDay: null,
      frequency: 'daily',
      intervalN: 1,
      weekdays: [],
    },
    ...overrides,
  }
}

const REPEAT_ITEM: BoardItemDto = makeBoardItem({
  id: 'repeat-1',
  kind: 'repeat',
  title: '每日整理错题',
  seriesId: 'series-1',
  repeatLabel: '每日',
  originDay: TEST_DAY,
})

function initWithRepeat(source: FakeBoardSource): void {
  source.board = {
    day: TEST_DAY,
    cards: [makeCard({ id: 'card-repeat', itemId: REPEAT_ITEM.id })],
    itemsById: { [REPEAT_ITEM.id]: REPEAT_ITEM },
  }
}

describe('board store：新建重复任务', () => {
  it('createRepeat 透传入参，创建后重拉当前板与框（数据层物化当天实例）', async () => {
    const { store, source } = setup()
    await store.init(source)
    const boardCallsBefore = source.calls.getBoard
    const trayCallsBefore = source.calls.listTray

    const created = await store.createRepeat(dailyInput())
    expect(created).toBe(true)
    expect(source.lastCreateRepeatInput).toEqual(dailyInput())
    expect(source.calls.getBoard).toBe(boardCallsBefore + 1)
    expect(source.calls.listTray).toBe(trayCallsBefore + 1)
    expect(store.lastError).toBeNull()
  })

  it('createRepeat 失败按错误码显示原因', async () => {
    const { store, source } = setup()
    await store.init(source)
    source.createRepeatImpl = async () => {
      throw boardError('BUSY', '数据库忙')
    }
    const created = await store.createRepeat(dailyInput())
    expect(created).toBe(false)
    expect(store.lastError).toBe(BUSY_MESSAGE)
  })
})

describe('board store：删除本次（series.skip）', () => {
  it('detailSeriesId 取重复实例的 seriesId；非重复任务为 null', async () => {
    const { store, source } = setup()
    initWithRepeat(source)
    await store.init(source)
    await store.openDetail('repeat-1')
    expect(store.detailSeriesId).toBe('series-1')

    store.closeDetail()
    source.board = {
      day: TEST_DAY,
      cards: [makeCard({ id: 'card-task', itemId: 'task-1' })],
      itemsById: {
        'task-1': makeBoardItem({ id: 'task-1', kind: 'task' }),
      },
    }
    await store.init(source)
    await store.openDetail('task-1')
    expect(store.detailSeriesId).toBeNull()
  })

  it('skipRepeatInstance 用 seriesId + originDay 调用 skip，成功后关闭面板并重拉快照', async () => {
    const { store, source } = setup()
    initWithRepeat(source)
    await store.init(source)
    await store.openDetail('repeat-1')
    const boardCallsBefore = source.calls.getBoard

    const skipped = await store.skipRepeatInstance()
    expect(skipped).toBe(true)
    expect(source.lastSkipRepeatInput).toEqual({
      seriesId: 'series-1',
      originDay: TEST_DAY,
    })
    expect(store.detailOpen).toBe(false)
    expect(source.calls.getBoard).toBe(boardCallsBefore + 1)
    expect(store.detailError).toBeNull()
  })

  it('skip 失败时就地显示原因，面板不关闭', async () => {
    const { store, source } = setup()
    initWithRepeat(source)
    await store.init(source)
    await store.openDetail('repeat-1')
    source.skipRepeatImpl = async () => {
      throw boardError('INVALID_INPUT', '这一次已经删除')
    }
    const skipped = await store.skipRepeatInstance()
    expect(skipped).toBe(false)
    expect(store.detailError).toBe('这一次已经删除')
    expect(store.detailOpen).toBe(true)
  })

  it('缺少 seriesId（非重复或数据缺失）时不调用 skip 并提示', async () => {
    const { store, source } = setup()
    source.board = {
      day: TEST_DAY,
      cards: [makeCard({ id: 'card-task', itemId: 'task-1' })],
      itemsById: { 'task-1': makeBoardItem({ id: 'task-1', kind: 'task' }) },
    }
    await store.init(source)
    await store.openDetail('task-1')
    const skipped = await store.skipRepeatInstance()
    expect(skipped).toBe(false)
    expect(source.calls.seriesSkip).toBe(0)
    expect(store.detailError).toBe('缺少重复规则信息，暂时无法删除本次')
  })

  it('目标实例的 originDay 正确传给 skip（不是当天日期）', async () => {
    const { store, source } = setup()
    const item: BoardItemDto = makeBoardItem({
      ...makeItem({ id: 'repeat-2', kind: 'repeat', seriesId: 'series-9', originDay: '2026-12-08' }),
      repeatLabel: '每 2 天',
    })
    source.board = {
      day: TEST_DAY,
      cards: [makeCard({ id: 'card-r', itemId: item.id })],
      itemsById: { [item.id]: item },
    }
    await store.init(source)
    await store.openDetail(item.id)
    await store.skipRepeatInstance()
    expect(source.lastSkipRepeatInput).toEqual({
      seriesId: 'series-9',
      originDay: '2026-12-08',
    })
  })
})

describe('board store：重复任务可完成（P1g 放开 transition 后）', () => {
  it('repeat 详情提供完成/取消；完成后动作变撤销完成，archived 仍为 false', async () => {
    const { store, source } = setup()
    initWithRepeat(source)
    await store.init(source)
    await store.openDetail('repeat-1')
    expect(store.detailActions.map((action) => action.label)).toEqual(['标记完成', '取消任务'])

    const transitioned = await store.transitionTask('done')
    expect(transitioned).toBe(true)
    expect(source.lastTransitionInput).toMatchObject({ itemId: 'repeat-1', target: 'done' })
    expect(store.detailActions.map((action) => action.label)).toEqual(['撤销完成'])
    expect(store.itemFor('repeat-1')?.statusOnDay).toBe('done')
    // 重复实例不归档：归档页只收 task/plain 与 book。
    expect(store.itemFor('repeat-1')?.archived).toBe(false)
  })
})
