import { describe, expect, it } from 'vitest'

import {
  allDayRowEntries,
  deadlineDone,
  deadlineLabel,
  defaultEventForm,
  eventFormFromDto,
  eventTimeLabel,
  headerDateLabel,
  indexCalendarRange,
  monthCellSummary,
  monthGrid,
  periodLabel,
  rangeFor,
  shiftPeriod,
  startOfMonth,
  startOfWeek,
  validateEventForm,
  weekDays,
  weekEventLayout,
  weekdayIndexMonday,
} from '../../src/renderer/lib/calendar'
import { makeDeadline, makeFixedEvent } from './testDoubles'

describe('calendar：周/月范围（两端都含）', () => {
  it('周一起始；2026-12-10（周四）当周为 12-07…12-13', () => {
    expect(startOfWeek('2026-12-10')).toBe('2026-12-07')
    expect(weekDays('2026-12-10')).toEqual([
      '2026-12-07',
      '2026-12-08',
      '2026-12-09',
      '2026-12-10',
      '2026-12-11',
      '2026-12-12',
      '2026-12-13',
    ])
    expect(weekdayIndexMonday('2026-12-10')).toBe(3)
    expect(weekdayIndexMonday('2026-12-13')).toBe(6)
  })

  it('周 range 传当周首尾（闭区间，不减一天）', () => {
    expect(rangeFor('week', '2026-12-10')).toEqual({
      startDay: '2026-12-07',
      endDay: '2026-12-13',
    })
  })

  it('月 range 覆盖溢出周：2026-12 从 11-30 到 2027-01-03', () => {
    const grid = monthGrid('2026-12-10')
    expect(grid.startDay).toBe('2026-11-30')
    expect(grid.endDay).toBe('2027-01-03')
    expect(grid.days[0]).toBe('2026-11-30')
    expect(grid.days[grid.days.length - 1]).toBe('2027-01-03')
    expect(rangeFor('month', '2026-12-10')).toEqual({
      startDay: '2026-11-30',
      endDay: '2027-01-03',
    })
  })

  it('翻期：周 ±7 天；月跨年；月锚点归 1 号', () => {
    expect(shiftPeriod('2026-12-10', 'week', 1)).toBe('2026-12-14')
    expect(shiftPeriod('2026-12-10', 'week', -1)).toBe('2026-11-30')
    expect(shiftPeriod('2026-12-10', 'month', 1)).toBe('2027-01-01')
    expect(shiftPeriod('2026-12-10', 'month', -1)).toBe('2026-11-01')
    expect(startOfMonth('2026-12-10')).toBe('2026-12-01')
  })

  it('期间标题：周显示起止、月显示年月；跨年周带年份', () => {
    expect(periodLabel('2026-12-10', 'week')).toBe('12 月 7 日 – 12 月 13 日')
    expect(periodLabel('2026-12-10', 'month')).toBe('2026 年 12 月')
    expect(periodLabel('2026-12-30', 'week')).toBe('2026 年 12 月 28 日 – 2027 年 1 月 3 日')
  })
})

describe('calendar：周视图定位与全天行', () => {
  it('定时日程按分钟定位到 0–24 轨（14:00–15:30）', () => {
    const event = makeFixedEvent({
      allDay: false,
      startLocal: '2026-12-10T14:00',
      endLocal: '2026-12-10T15:30',
    })
    const block = weekEventLayout(event)
    expect(block).not.toBeNull()
    expect(block?.topPercent).toBeCloseTo((14 / 24) * 100, 5)
    expect(block?.heightPercent).toBeCloseTo((1.5 / 24) * 100, 5)
  })

  it('全天日程不产生时间轴块；跨日定时截到 24:00', () => {
    expect(weekEventLayout(makeFixedEvent({ allDay: true }))).toBeNull()
    const overnight = weekEventLayout(
      makeFixedEvent({
        allDay: false,
        startLocal: '2026-12-10T23:00',
        endLocal: '2026-12-11T01:00',
      }),
    )
    expect(overnight?.topPercent).toBeCloseTo((23 / 24) * 100, 5)
    expect(overnight?.heightPercent).toBeCloseTo((1 / 24) * 100, 5)
  })

  it('全天行先放全天日程、再放截止提醒（截止不占时段）', () => {
    const allDayEvent = makeFixedEvent({ id: 'e1', allDay: true, title: '全天事' })
    const timedEvent = makeFixedEvent({
      id: 'e2',
      allDay: false,
      startLocal: '2026-12-10T09:00',
      endLocal: '2026-12-10T10:00',
    })
    const deadline = makeDeadline({ itemId: 't1', title: '截止任务' })
    const entries = allDayRowEntries([timedEvent, allDayEvent], [deadline])
    expect(entries.map((entry) => entry.kind)).toEqual(['event', 'deadline'])
    expect(deadlineLabel(deadline)).toBe('⚑ 截止 · 截止任务')
  })

  it('截止完成态：done 划线（由模板加勾）', () => {
    expect(deadlineDone(makeDeadline({ statusOnDay: 'done' }))).toBe(true)
    expect(deadlineDone(makeDeadline({ statusOnDay: 'pending' }))).toBe(false)
  })

  it('时间文案与表头日期文案', () => {
    expect(
      eventTimeLabel(
        makeFixedEvent({
          allDay: false,
          startLocal: '2026-12-10T14:00',
          endLocal: '2026-12-10T15:30',
        }),
      ),
    ).toBe('14:00 – 15:30')
    expect(eventTimeLabel(makeFixedEvent({ allDay: true }))).toBe('全天')
    expect(headerDateLabel('2026-12-07')).toBe('12 月 7 日')
  })

  it('月格摘要超过上限显示溢出数量（N = 总数 − 3）', () => {
    const events = [
      makeFixedEvent({ id: 'e1', title: '一' }),
      makeFixedEvent({ id: 'e2', title: '二' }),
      makeFixedEvent({ id: 'e3', title: '三' }),
    ]
    const deadlines = [
      makeDeadline({ itemId: 'd1', title: '甲' }),
      makeDeadline({ itemId: 'd2', title: '乙' }),
    ]
    const summary = monthCellSummary(events, deadlines)
    expect(summary.items).toHaveLength(3)
    expect(summary.overflow).toBe(2)
    expect(summary.items[0]?.text).toBe('一')
    expect(summary.items[2]?.text).toBe('三')

    const full = monthCellSummary(events.slice(0, 1), deadlines.slice(0, 1))
    expect(full.overflow).toBe(0)
  })

  it('indexCalendarRange 按日期建索引', () => {
    const event = makeFixedEvent({ eventDay: '2026-12-10' })
    const deadline = makeDeadline({ dueDay: '2026-12-11' })
    const indexed = indexCalendarRange({
      startDay: '2026-12-07',
      endDay: '2026-12-13',
      events: [event],
      deadlines: [deadline],
      blocks: [],
    })
    expect(indexed.eventsByDay.get('2026-12-10')).toHaveLength(1)
    expect(indexed.deadlinesByDay.get('2026-12-11')).toHaveLength(1)
  })
})

describe('calendar：日程表单校验', () => {
  const base = {
    title: '组会',
    eventDay: '2026-12-10',
    allDay: false,
    startTime: '14:00',
    endTime: '15:30',
  }

  it('合法定时日程 → SaveEventInput（无 id/version 表示新建）', () => {
    const result = validateEventForm(base)
    expect(result.canSave).toBe(true)
    expect(result.input).toEqual({
      eventDay: '2026-12-10',
      title: '组会',
      allDay: false,
      startLocal: '2026-12-10T14:00',
      endLocal: '2026-12-10T15:30',
    })
  })

  it('全天日程：隐藏时分，payload startLocal/endLocal 为 null', () => {
    const result = validateEventForm({ ...base, allDay: true, startTime: '', endTime: '' })
    expect(result.canSave).toBe(true)
    expect(result.input).toMatchObject({ allDay: true, startLocal: null, endLocal: null })
  })

  it('名称空/超 200 字、日期非法、结束早于或等于开始 → 禁用并给原因', () => {
    expect(validateEventForm({ ...base, title: '   ' }).titleError).toBe('日程名称不能为空')
    expect(
      validateEventForm({ ...base, title: '字'.repeat(201) }).titleError,
    ).toContain('200')
    expect(validateEventForm({ ...base, eventDay: '2026-02-30' }).dayError).toBe('日期不合法')
    expect(validateEventForm({ ...base, endTime: '13:00' }).endError).toBe(
      '结束时间必须晚于开始时间',
    )
    expect(validateEventForm({ ...base, endTime: '14:00' }).endError).toBe(
      '结束时间必须晚于开始时间',
    )
    expect(validateEventForm({ ...base, startTime: '9:00' }).startError).toContain('HH:mm')
  })

  it('编辑带 id + expectedVersion；表单初值还原时间', () => {
    const event = makeFixedEvent({
      allDay: false,
      startLocal: '2026-12-10T08:00',
      endLocal: '2026-12-10T09:30',
    })
    expect(eventFormFromDto(event)).toEqual({
      title: '替身日程',
      eventDay: '2026-12-10',
      allDay: false,
      startTime: '08:00',
      endTime: '09:30',
    })
    const result = validateEventForm(eventFormFromDto(event), { id: 'event-1', expectedVersion: 3 })
    expect(result.input).toMatchObject({ id: 'event-1', expectedVersion: 3 })
  })

  it('默认新建表单 09:00–10:00 定时', () => {
    expect(defaultEventForm('2026-12-10')).toEqual({
      title: '',
      eventDay: '2026-12-10',
      allDay: false,
      startTime: '09:00',
      endTime: '10:00',
    })
  })
})
