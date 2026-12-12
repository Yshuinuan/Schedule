import { describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

import { BoardDataError } from '../../src/renderer/data/errors'
import { CALENDAR_STALE_MESSAGE, useCalendarStore } from '../../src/renderer/stores/calendar'
import { FakeCalendarSource, makeDeadline, makeFixedEvent } from './testDoubles'

const ANCHOR = '2026-12-10'

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

function setup(): { store: ReturnType<typeof useCalendarStore>; source: FakeCalendarSource } {
  setActivePinia(createPinia())
  const store = useCalendarStore()
  const source = new FakeCalendarSource()
  store.setSource(source)
  store.anchorDay = ANCHOR
  store.today = ANCHOR
  return { store, source }
}

function staleError(): BoardDataError {
  return new BoardDataError({ code: 'STALE_VERSION', message: '过期', retryable: false })
}

describe('calendar store：区间拉取（闭区间原样传出）', () => {
  it('周视图一次 range 传当周首尾，不少减一天', async () => {
    const { store, source } = setup()
    await store.load()
    expect(store.view).toBe('week')
    expect(source.lastRangeInput).toEqual({ startDay: '2026-12-07', endDay: '2026-12-13' })
    expect(store.range?.startDay).toBe('2026-12-07')
  })

  it('切月视图：锚点归月首，range 覆盖溢出周', async () => {
    const { store, source } = setup()
    store.setView('month')
    await flush()
    expect(store.view).toBe('month')
    expect(store.anchorDay).toBe('2026-12-01')
    expect(source.lastRangeInput).toEqual({ startDay: '2026-11-30', endDay: '2027-01-03' })
  })

  it('前后翻期重新拉取；月视图跨年', async () => {
    const { store, source } = setup()
    store.setView('month')
    await flush()
    store.nextPeriod()
    await flush()
    expect(store.anchorDay).toBe('2027-01-01')
    expect(source.calls.range).toBeGreaterThanOrEqual(2)
    store.prevPeriod()
    await flush()
    expect(store.anchorDay).toBe('2026-12-01')
  })

  it('indexed 数据可按日取事件与截止；periodText 展示当前期间', async () => {
    const { store, source } = setup()
    const event = makeFixedEvent({ id: 'e1', eventDay: ANCHOR })
    const deadline = makeDeadline({ itemId: 'd1', dueDay: '2026-12-11' })
    source.rangeResult = {
      startDay: '2026-12-07',
      endDay: '2026-12-13',
      events: [event],
      deadlines: [deadline],
      blocks: [],
    }
    await store.load()
    expect(store.eventsOf(ANCHOR)).toHaveLength(1)
    expect(store.deadlinesOf('2026-12-11')).toHaveLength(1)
    expect(store.periodText).toBe('12 月 7 日 – 12 月 13 日')
  })

  it('加载失败就地显示原因', async () => {
    const { store, source } = setup()
    source.rangeImpl = async () => {
      throw staleError()
    }
    await store.load()
    expect(store.error).toBe(CALENDAR_STALE_MESSAGE)
  })
})

describe('calendar store：新建/改期/删除表单', () => {
  it('新建：无 id 调 saveEvent，成功后关闭新建面板并重拉', async () => {
    const { store, source } = setup()
    await store.load()
    store.openCreate('2026-12-11')
    const callsBefore = source.calls.range
    const saved = await store.saveEvent({
      eventDay: '2026-12-11',
      title: '组会',
      allDay: false,
      startLocal: '2026-12-11T14:00',
      endLocal: '2026-12-11T15:30',
    })
    expect(saved).toBe(true)
    expect(source.lastSaveEventInput).toMatchObject({ eventDay: '2026-12-11', title: '组会' })
    expect(source.lastSaveEventInput?.id).toBeUndefined()
    expect(store.createOpen).toBe(false)
    expect(source.calls.range).toBe(callsBefore + 1)
  })

  it('改期：带 id + expectedVersion，成功后关闭编辑表单', async () => {
    const { store, source } = setup()
    const event = makeFixedEvent({
      id: 'e1',
      version: 3,
      eventDay: ANCHOR,
      allDay: false,
      startLocal: `${ANCHOR}T09:00`,
      endLocal: `${ANCHOR}T10:00`,
    })
    store.openEditor(event)
    const saved = await store.saveEvent({
      id: 'e1',
      expectedVersion: 3,
      eventDay: '2026-12-11',
      title: '改期后的组会',
      allDay: true,
      startLocal: null,
      endLocal: null,
    })
    expect(saved).toBe(true)
    expect(source.lastSaveEventInput).toEqual({
      id: 'e1',
      expectedVersion: 3,
      eventDay: '2026-12-11',
      title: '改期后的组会',
      allDay: true,
      startLocal: null,
      endLocal: null,
    })
    expect(store.editorOpen).toBe(false)
  })

  it('保存 STALE_VERSION：提示并重拉，表单保持打开', async () => {
    const { store, source } = setup()
    const callsBefore = source.calls.range
    store.openCreate(ANCHOR)
    source.saveEventImpl = async () => {
      throw staleError()
    }
    const saved = await store.saveEvent({
      eventDay: ANCHOR,
      title: '冲突',
      allDay: true,
      startLocal: null,
      endLocal: null,
    })
    expect(saved).toBe(false)
    expect(store.error).toBe(CALENDAR_STALE_MESSAGE)
    expect(store.createOpen).toBe(true)
    expect(source.calls.range).toBe(callsBefore + 1)
  })

  it('删除：带 id + expectedVersion，成功后关闭编辑并重拉；STALE 保持打开', async () => {
    const { store, source } = setup()
    const event = makeFixedEvent({ id: 'e1', version: 2 })
    store.openEditor(event)
    expect(await store.deleteEvent(event)).toBe(true)
    expect(source.lastDeleteEventInput).toEqual({ id: 'e1', expectedVersion: 2 })
    expect(store.editorOpen).toBe(false)

    const callsBefore = source.calls.range
    store.openEditor(event)
    source.deleteEventImpl = async () => {
      throw staleError()
    }
    expect(await store.deleteEvent(event)).toBe(false)
    expect(store.error).toBe(CALENDAR_STALE_MESSAGE)
    expect(store.editorOpen).toBe(true)
    expect(source.calls.range).toBe(callsBefore + 1)
  })

  it('focusDay 保留日历锚点；openCreate 默认用今天', () => {
    const { store } = setup()
    store.focusDay('2026-12-20')
    expect(store.anchorDay).toBe('2026-12-20')
    store.openCreate()
    expect(store.createDay).toBe(ANCHOR)
    store.openCreate('2026-12-21')
    expect(store.createDay).toBe('2026-12-21')
  })
})
