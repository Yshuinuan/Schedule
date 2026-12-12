import { describe, expect, it } from 'vitest'

import { createIpcCalendarDataSource } from '../../src/renderer/data/calendarIpcDataSource'
import { createMemoryCalendarDataSource } from '../../src/renderer/data/calendarMemoryDataSource'
import { BoardDataError } from '../../src/renderer/data/errors'
import { TEST_DAY, fail, makeMockApi } from './testDoubles'

describe('calendarIpcDataSource：三条命令解包', () => {
  it('range 透传闭区间并解包 DTO', async () => {
    const { api, calls, state } = makeMockApi()
    const result = await createIpcCalendarDataSource(api).range({
      startDay: '2026-12-07',
      endDay: '2026-12-13',
    })
    expect(state.lastRangeInput).toEqual({ startDay: '2026-12-07', endDay: '2026-12-13' })
    expect(calls.calendarRange).toBe(1)
    expect(result.startDay).toBe('2026-12-07')
    expect(result.endDay).toBe('2026-12-13')
  })

  it('saveEvent 透传入参（含 id/expectedVersion）并解包', async () => {
    const { api, state } = makeMockApi()
    const saved = await createIpcCalendarDataSource(api).saveEvent({
      id: 'event-1',
      expectedVersion: 2,
      eventDay: TEST_DAY,
      title: '组会',
      allDay: true,
      startLocal: null,
      endLocal: null,
    })
    expect(state.lastSaveEventInput).toMatchObject({
      id: 'event-1',
      expectedVersion: 2,
      title: '组会',
    })
    expect(saved.title).toBe('组会')
  })

  it('deleteEvent 透传 id/version；失败转 BoardDataError', async () => {
    const { api, state } = makeMockApi()
    const source = createIpcCalendarDataSource(api)
    await source.deleteEvent({ id: 'event-1', expectedVersion: 3 })
    expect(state.lastDeleteEventInput).toEqual({ id: 'event-1', expectedVersion: 3 })

    api.calendar.saveEvent = async () => fail('STALE_VERSION', '日程已在别处更新')
    await expect(
      source.saveEvent({ eventDay: TEST_DAY, title: '冲突', allDay: true, startLocal: null, endLocal: null }),
    ).rejects.toBeInstanceOf(BoardDataError)
  })
})

describe('calendarMemoryDataSource：浏览器兜底实现', () => {
  it('新建 → range 按闭区间命中 → 改期 → 删除', async () => {
    const source = createMemoryCalendarDataSource()
    const created = await source.saveEvent({
      eventDay: '2026-12-10',
      title: '组会',
      allDay: false,
      startLocal: '2026-12-10T14:00',
      endLocal: '2026-12-10T15:30',
    })
    expect(created.version).toBe(1)

    const range = await source.range({ startDay: '2026-12-10', endDay: '2026-12-10' })
    expect(range.events).toHaveLength(1)

    const moved = await source.saveEvent({
      id: created.id,
      expectedVersion: 1,
      eventDay: '2026-12-11',
      title: '组会',
      allDay: true,
      startLocal: null,
      endLocal: null,
    })
    expect(moved).toMatchObject({ eventDay: '2026-12-11', allDay: true, version: 2 })
    expect((await source.range({ startDay: '2026-12-10', endDay: '2026-12-10' })).events).toHaveLength(0)

    await source.deleteEvent({ id: created.id, expectedVersion: 2 })
    expect((await source.range({ startDay: '2026-12-11', endDay: '2026-12-11' })).events).toHaveLength(0)
  })

  it('校验：空名/结束早于开始/版本过期', async () => {
    const source = createMemoryCalendarDataSource()
    await expect(
      source.saveEvent({ eventDay: TEST_DAY, title: '   ', allDay: true, startLocal: null, endLocal: null }),
    ).rejects.toThrow('名称不能为空')
    await expect(
      source.saveEvent({
        eventDay: TEST_DAY,
        title: 'x',
        allDay: false,
        startLocal: `${TEST_DAY}T10:00`,
        endLocal: `${TEST_DAY}T09:00`,
      }),
    ).rejects.toThrow('结束时间')
    const created = await source.saveEvent({
      eventDay: TEST_DAY,
      title: 'x',
      allDay: true,
      startLocal: null,
      endLocal: null,
    })
    await expect(
      source.saveEvent({
        id: created.id,
        expectedVersion: 99,
        eventDay: TEST_DAY,
        title: 'x',
        allDay: true,
        startLocal: null,
        endLocal: null,
      }),
    ).rejects.toThrow('别处更新')
  })
})
