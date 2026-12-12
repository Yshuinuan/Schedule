import { describe, expect, it } from 'vitest'

import { freeSegmentsForDay } from '../../src/renderer/lib/calendar'
import { makeFixedEvent, makePlanBlock } from './testDoubles'

const DAY = '2026-12-10'

function event(start: string, end: string, overrides: Parameters<typeof makeFixedEvent>[0] = {}) {
  return makeFixedEvent({
    allDay: false,
    startLocal: `${DAY}T${start}`,
    endLocal: `${DAY}T${end}`,
    ...overrides,
  })
}

describe('空闲时间：区间并集取补集（R25）', () => {
  it('没有日程/块 → 全天 00:00–24:00 都空闲', () => {
    const segments = freeSegmentsForDay([], [], DAY)
    expect(segments).toHaveLength(1)
    expect(segments[0]).toMatchObject({ startMinutes: 0, endMinutes: 1440 })
    expect(segments[0]?.topPercent).toBe(0)
    expect(segments[0]?.heightPercent).toBe(100)
  })

  it('14:00–15:30 有日程 → 该时段不标空闲，其余标出', () => {
    const segments = freeSegmentsForDay([event('14:00', '15:30')], [], DAY)
    expect(segments).toEqual([
      expect.objectContaining({ startMinutes: 0, endMinutes: 14 * 60 }),
      expect.objectContaining({ startMinutes: 15 * 60 + 30, endMinutes: 24 * 60 }),
    ])
  })

  it('重叠日程合并；端点相接算连续（不产生 0 长度空闲）', () => {
    const segments = freeSegmentsForDay(
      [event('10:00', '11:30'), event('11:00', '12:00'), event('12:00', '13:00')],
      [],
      DAY,
    )
    expect(segments).toEqual([
      expect.objectContaining({ startMinutes: 0, endMinutes: 600 }),
      expect.objectContaining({ startMinutes: 780, endMinutes: 1440 }),
    ])
    expect(segments.some((segment) => segment.startMinutes === 720)).toBe(false)
  })

  it('全天日程与截止投影不参与；0:00/24:00 边界', () => {
    const allDay = makeFixedEvent({ allDay: true, startLocal: null, endLocal: null })
    const early = event('00:00', '01:00')
    const late = event('23:00', '23:59')
    const segments = freeSegmentsForDay([allDay, early, late], [], DAY)
    expect(segments).toEqual([
      expect.objectContaining({ startMinutes: 60, endMinutes: 23 * 60 }),
      expect.objectContaining({ startMinutes: 23 * 60 + 59, endMinutes: 1440 }),
    ])
  })

  it('跨日块按天切段：当天 22:00–24:00 占掉，次日 00:00–01:00 占掉', () => {
    const block = makePlanBlock({
      id: 'b-cross',
      itemId: 'task-1',
      startLocal: `${DAY}T22:00`,
      endLocal: '2026-12-11T01:00',
    })
    const day1 = freeSegmentsForDay([], [block], DAY)
    expect(day1).toEqual([expect.objectContaining({ startMinutes: 0, endMinutes: 22 * 60 })])
    const day2 = freeSegmentsForDay([], [block], '2026-12-11')
    expect(day2).toEqual([expect.objectContaining({ startMinutes: 60, endMinutes: 1440 })])
  })

  it('日程 + 块一起占用时补集正确（14:00–15:30 日程与 16:00–17:00 块之间保留空闲）', () => {
    const block = makePlanBlock({
      id: 'b1',
      itemId: 'task-1',
      startLocal: `${DAY}T16:00`,
      endLocal: `${DAY}T17:00`,
    })
    const segments = freeSegmentsForDay([event('14:00', '15:30')], [block], DAY)
    expect(segments).toEqual([
      expect.objectContaining({ startMinutes: 0, endMinutes: 840 }),
      expect.objectContaining({ startMinutes: 930, endMinutes: 960 }),
      expect.objectContaining({ startMinutes: 1020, endMinutes: 1440 }),
    ])
  })

  it('取消的日程不占用；其它日期的日程不影响本日', () => {
    const cancelled = event('09:00', '10:00', { cancelled: true })
    const otherDay = makeFixedEvent({
      allDay: false,
      eventDay: '2026-12-09',
      startLocal: '2026-12-09T09:00',
      endLocal: '2026-12-09T10:00',
    })
    expect(freeSegmentsForDay([cancelled, otherDay], [], DAY)).toHaveLength(1)
  })
})
