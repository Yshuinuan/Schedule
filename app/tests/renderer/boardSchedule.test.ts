import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'

import BoardSchedule from '../../src/renderer/components/BoardSchedule.vue'
import { boardScheduleRows } from '../../src/renderer/lib/boardSchedule'
import type { CalendarRangeDto } from '../../src/shared/api'
import { TEST_DAY, makeDeadline, makeFixedEvent } from './testDoubles'

const DAY = TEST_DAY

function makeRange(overrides: Partial<CalendarRangeDto> = {}): CalendarRangeDto {
  return {
    startDay: DAY,
    endDay: DAY,
    events: [],
    deadlines: [],
    blocks: [],
    ...overrides,
  }
}

describe('boardScheduleRows：全天 → 截止 → 定时', () => {
  it('排序：全天日程、截止旗标、定时日程按 startLocal；过滤取消/其它日期', () => {
    const range = makeRange({
      events: [
        makeFixedEvent({
          id: 'timed-late',
          eventDay: DAY,
          title: '下午会',
          allDay: false,
          startLocal: `${DAY}T14:00`,
          endLocal: `${DAY}T15:00`,
        }),
        makeFixedEvent({
          id: 'all-day-b',
          eventDay: DAY,
          title: '乙全天',
          allDay: true,
          startLocal: null,
          endLocal: null,
        }),
        makeFixedEvent({
          id: 'timed-early',
          eventDay: DAY,
          title: '早会',
          allDay: false,
          startLocal: `${DAY}T09:00`,
          endLocal: `${DAY}T09:30`,
        }),
        makeFixedEvent({
          id: 'all-day-a',
          eventDay: DAY,
          title: '甲全天',
          allDay: true,
          startLocal: null,
          endLocal: null,
        }),
        makeFixedEvent({ id: 'other-day', eventDay: '2026-12-14', title: '明天', allDay: true }),
        makeFixedEvent({ id: 'cancelled', eventDay: DAY, title: '已取消', cancelled: true }),
      ],
      deadlines: [
        makeDeadline({ itemId: 'd-b', dueDay: DAY, title: '交周报', statusOnDay: 'pending' }),
        makeDeadline({ itemId: 'd-a', dueDay: DAY, title: '完成复习', statusOnDay: 'done' }),
      ],
    })
    const rows = boardScheduleRows(range, DAY)
    expect(rows.map((row) => row.kind)).toEqual([
      'event',
      'event',
      'deadline',
      'deadline',
      'event',
      'event',
    ])
    expect(rows.map((row) => row.title)).toEqual([
      '甲全天',
      '乙全天',
      '交周报',
      '完成复习',
      '早会',
      '下午会',
    ])
    expect(rows[2]?.text).toBe('⚑ 截止 · 交周报')
    expect(rows[2]?.done).toBe(false)
    expect(rows[3]?.done).toBe(true)
    expect(rows[4]?.timeLabel).toBe('09:00 – 09:30')
    expect(rows[0]?.timeLabel).toBe('全天')
    expect(rows.some((row) => row.title === '已取消')).toBe(false)
    expect(rows.some((row) => row.title === '明天')).toBe(false)
  })

  it('空 range / 空日期返回空数组', () => {
    expect(boardScheduleRows(null, DAY)).toEqual([])
    expect(boardScheduleRows(makeRange(), DAY)).toEqual([])
  })
})

describe('BoardSchedule：渲染与点击回调', () => {
  const rows = boardScheduleRows(
    makeRange({
      events: [
        makeFixedEvent({
          id: 'e1',
          eventDay: DAY,
          title: '晨会',
          allDay: false,
          startLocal: `${DAY}T08:30`,
          endLocal: `${DAY}T09:00`,
        }),
      ],
      deadlines: [
        makeDeadline({ itemId: 'task-1', dueDay: DAY, title: '复习', statusOnDay: 'done' }),
      ],
    }),
    DAY,
  )

  it('空态、日程与截止；截止 done 有勾和划线类', async () => {
    const wrapper = mount(BoardSchedule, {
      props: { rows, loading: false, error: null },
    })
    expect(wrapper.find('[data-board-schedule-event]').text()).toContain('08:30 – 09:00')
    const deadline = wrapper.find('[data-board-schedule-deadline]')
    expect(deadline.find('.board-schedule__time').text()).toBe('⚑ 截止')
    expect(deadline.find('.board-schedule__deadline-text').text()).toBe('复习')
    expect(deadline.attributes('data-deadline-done')).toBe('true')
    expect(deadline.find('[data-board-schedule-check]').text()).toBe('✓')
    expect(deadline.classes()).toContain('is-done')
    await wrapper.find('[data-board-schedule-event]').trigger('click')
    expect(wrapper.emitted('openEvent')?.[0]?.[0]).toMatchObject({ id: 'e1' })
    await deadline.trigger('click')
    expect(wrapper.emitted('openDeadline')?.[0]?.[0]).toBe('task-1')
    wrapper.unmount()
  })

  it('当前时段高亮，恰好到结束时间就移除', async () => {
    const wrapper = mount(BoardSchedule, { props: { rows, time: '08:30', loading: false, error: null } })
    expect(wrapper.get('.is-next').text()).toContain('晨会')
    await wrapper.setProps({ time: '09:00' })
    expect(wrapper.find('.is-next').exists()).toBe(false)
  })

  it('非今天不误标为今日，也不按现在的时刻高亮', () => {
    const wrapper = mount(BoardSchedule, { props: { rows, isToday: false, time: '08:30', loading: false, error: null } })
    expect(wrapper.get('.board-schedule__label').text()).toBe('当日日程')
    expect(wrapper.find('.is-next').exists()).toBe(false)
  })

  it('加载/错误/空态文案', () => {
    const empty = mount(BoardSchedule, { props: { rows: [], loading: false, error: null } })
    expect(empty.find('[data-board-schedule-empty]').text()).toBe('今天没有安排的日程')
    empty.unmount()
    const loading = mount(BoardSchedule, { props: { rows: [], loading: true, error: null } })
    expect(loading.find('[data-board-schedule-loading]').exists()).toBe(true)
    loading.unmount()
    const error = mount(BoardSchedule, {
      props: { rows: [], loading: false, error: '数据库忙' },
    })
    expect(error.find('[data-board-schedule-error]').text()).toBe('数据库忙')
    error.unmount()
  })
})
