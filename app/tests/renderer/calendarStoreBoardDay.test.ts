import { describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

import { useCalendarStore } from '../../src/renderer/stores/calendar'
import { FakeCalendarSource, TEST_DAY, makeDeadline, makeFixedEvent } from './testDoubles'

describe('calendar store：白板今日日程单独拉当天区间', () => {
  it('loadBoardDay 只传 startDay=endDay，不覆盖日历页 range', async () => {
    setActivePinia(createPinia())
    const store = useCalendarStore()
    const source = new FakeCalendarSource()
    store.setSource(source)
    store.range = null
    source.rangeResult = {
      startDay: TEST_DAY,
      endDay: TEST_DAY,
      events: [makeFixedEvent({ id: 'e1', eventDay: TEST_DAY, title: '晨会' })],
      deadlines: [makeDeadline({ itemId: 'task-1', dueDay: TEST_DAY, title: '复习' })],
      blocks: [],
    }

    await store.loadBoardDay(TEST_DAY)
    expect(source.lastRangeInput).toEqual({ startDay: TEST_DAY, endDay: TEST_DAY })
    expect(store.boardDay).toBe(TEST_DAY)
    expect(store.boardDayRange?.events).toHaveLength(1)
    expect(store.range).toBeNull()
    expect(store.boardDayLoading).toBe(false)
    expect(store.boardDayError).toBeNull()
  })

  it('快速切日时，旧请求失败不能清空新日期的日程', async () => {
    setActivePinia(createPinia())
    const store = useCalendarStore()
    const source = new FakeCalendarSource()
    store.setSource(source)
    let rejectOld!: (error: Error) => void
    const delayed = new Promise<never>((_, reject) => { rejectOld = reject })
    source.rangeImpl = () => delayed
    const first = store.loadBoardDay('2026-01-01')
    source.rangeImpl = async () => ({ startDay: TEST_DAY, endDay: TEST_DAY, events: [], blocks: [], deadlines: [] })
    await store.loadBoardDay(TEST_DAY)
    rejectOld(new Error('旧请求失败'))
    await first
    expect(store.boardDayRange?.startDay).toBe(TEST_DAY)
    expect(store.boardDayError).toBeNull()
  })

  it('失败时就地记录错误，不抛给页面', async () => {
    setActivePinia(createPinia())
    const store = useCalendarStore()
    const source = new FakeCalendarSource()
    store.setSource(source)
    source.rangeImpl = async () => {
      throw new Error('数据库忙')
    }
    await store.loadBoardDay(TEST_DAY)
    expect(store.boardDayError).toBe('数据库忙')
    expect(store.boardDayRange).toBeNull()
    expect(store.boardDayLoading).toBe(false)
  })
})
