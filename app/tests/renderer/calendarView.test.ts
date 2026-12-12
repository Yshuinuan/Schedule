import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

import CalendarView from '../../src/renderer/views/CalendarView.vue'
import { useBoardStore } from '../../src/renderer/stores/board'
import { useCalendarStore } from '../../src/renderer/stores/calendar'
import { usePageStore } from '../../src/renderer/stores/page'
import { FakeCalendarSource, TEST_DAY, makeDeadline, makeFixedEvent, makePlanBlock } from './testDoubles'

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

async function setup(options: {
  view?: 'week' | 'month'
  events?: ReturnType<typeof makeFixedEvent>[]
  deadlines?: ReturnType<typeof makeDeadline>[]
  blocks?: ReturnType<typeof makePlanBlock>[]
} = {}): Promise<{
  store: ReturnType<typeof useCalendarStore>
  page: ReturnType<typeof usePageStore>
  board: ReturnType<typeof useBoardStore>
  source: FakeCalendarSource
}> {
  setActivePinia(createPinia())
  const store = useCalendarStore()
  const page = usePageStore()
  const board = useBoardStore()
  const source = new FakeCalendarSource()
  store.setSource(source)
  store.anchorDay = TEST_DAY
  store.today = TEST_DAY
  source.rangeResult = {
    startDay: TEST_DAY,
    endDay: TEST_DAY,
    events: options.events ?? [],
    deadlines: options.deadlines ?? [],
    blocks: options.blocks ?? [],
  }
  if (options.view === 'month') {
    store.setView('month')
    await flush()
  }
  await store.load()
  return { store, page, board, source }
}

function mountCalendar(): ReturnType<typeof mount> {
  return mount(CalendarView, { props: { active: false } })
}

describe('CalendarView：周视图布局', () => {
  it('表头是日期与星期；全天行在小时轴之前', async () => {
    await setup()
    const wrapper = mountCalendar()
    const headers = wrapper.findAll('[data-week-day-header]')
    expect(headers).toHaveLength(7)
    expect(headers[0]?.text()).toContain('12 月 7 日')
    expect(headers[0]?.text()).toContain('周一')
    expect(headers[6]?.text()).toContain('周日')

    const html = wrapper.html()
    const allDayIndex = html.indexOf('data-allday-cell')
    const axisIndex = html.indexOf('data-calendar-time-axis')
    expect(allDayIndex).toBeGreaterThan(-1)
    expect(axisIndex).toBeGreaterThan(allDayIndex)
    wrapper.unmount()
  })

  it('定时日程按 startLocal/endLocal 定位；全天日程只进全天行', async () => {
    const timed = makeFixedEvent({
      id: 'e-timed',
      title: '组会',
      eventDay: TEST_DAY,
      allDay: false,
      startLocal: `${TEST_DAY}T14:00`,
      endLocal: `${TEST_DAY}T15:30`,
    })
    const allDay = makeFixedEvent({
      id: 'e-allday',
      title: '生日',
      eventDay: TEST_DAY,
      allDay: true,
    })
    await setup({ events: [timed, allDay] })
    const wrapper = mountCalendar()

    const block = wrapper.find('[data-event-block]')
    expect(block.exists()).toBe(true)
    expect(block.attributes('data-event-id')).toBe('e-timed')
    const top = Number.parseFloat(block.attributes('style')?.match(/top: ([\d.]+)%/)?.[1] ?? '0')
    const height = Number.parseFloat(
      block.attributes('style')?.match(/height: ([\d.]+)%/)?.[1] ?? '0',
    )
    expect(top).toBeCloseTo((14 / 24) * 100, 1)
    expect(height).toBeCloseTo((1.5 / 24) * 100, 1)

    const allDayEvent = wrapper.find('[data-allday-event]')
    expect(allDayEvent.text()).toBe('生日')
    // 全天日程不产生时间轴块。
    expect(wrapper.findAll('[data-event-block]')).toHaveLength(1)
    wrapper.unmount()
  })

  it('截止旗标在全天行显示「⚑ 截止 · 任务名」；done 加勾划线且不占时段', async () => {
    await setup({
      deadlines: [
        makeDeadline({ itemId: 'd-pending', title: '交周报', statusOnDay: 'pending' }),
        makeDeadline({ itemId: 'd-done', title: '已完成任务', statusOnDay: 'done' }),
      ],
    })
    const wrapper = mountCalendar()
    const chips = wrapper.findAll('[data-deadline]')
    expect(chips).toHaveLength(2)
    expect(chips[0]?.text()).toContain('⚑ 截止 · 交周报')
    expect(chips[0]?.attributes('data-deadline-done')).toBe('false')
    expect(chips[1]?.attributes('data-deadline-done')).toBe('true')
    expect(chips[1]?.classes()).toContain('is-done')
    expect(chips[1]?.find('[data-deadline-check]').exists()).toBe(true)
    // 截止只出现在全天格，不在时间轴列内。
    expect(wrapper.find('[data-week-day] [data-deadline]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('双击日期表头跳白板，日历锚点留在该日', async () => {
    const { store, page } = await setup()
    const wrapper = mountCalendar()
    await wrapper.findAll('[data-week-day-header]')[2]?.trigger('dblclick')
    await flush()
    expect(store.anchorDay).toBe('2026-12-09')
    expect(page.currentPage).toBe('board')
    wrapper.unmount()
  })
})

describe('CalendarView：月视图', () => {
  it('格内摘要 + 另有 N 项；不渲染小时格', async () => {
    const events = [
      makeFixedEvent({ id: 'm1', eventDay: TEST_DAY, title: '一' }),
      makeFixedEvent({ id: 'm2', eventDay: TEST_DAY, title: '二' }),
    ]
    const deadlines = [
      makeDeadline({ itemId: 'md1', dueDay: TEST_DAY, title: '甲' }),
      makeDeadline({ itemId: 'md2', dueDay: TEST_DAY, title: '乙' }),
    ]
    await setup({ view: 'month', events, deadlines })
    const wrapper = mountCalendar()
    expect(wrapper.find('[data-calendar-month]').exists()).toBe(true)
    expect(wrapper.find('[data-calendar-time-axis]').exists()).toBe(false)

    const cell = wrapper.find(`[data-month-day][data-day="${TEST_DAY}"]`)
    expect(cell.exists()).toBe(true)
    expect(cell.findAll('[data-month-item]')).toHaveLength(3)
    expect(cell.find('[data-month-overflow]').text()).toBe('另有 1 项')
    wrapper.unmount()
  })

  it('双击日期格跳白板', async () => {
    const { store, page } = await setup({ view: 'month' })
    const wrapper = mountCalendar()
    await wrapper.find(`[data-month-day][data-day="2026-12-15"]`).trigger('dblclick')
    await flush()
    expect(store.anchorDay).toBe('2026-12-15')
    expect(page.currentPage).toBe('board')
    wrapper.unmount()
  })
})

describe('CalendarView：日历悬浮工具', () => {
  it('周/月切换、上一期、下一期、返回白板、新建', async () => {
    const { store, page, source } = await setup()
    const wrapper = mountCalendar()
    const rangeCallsBefore = source.calls.range

    await wrapper.find('[data-calendar-view-toggle]').trigger('click')
    await flush()
    expect(store.view).toBe('month')
    expect(source.calls.range).toBeGreaterThan(rangeCallsBefore)
    expect(store.anchorDay).toBe('2026-12-01')

    await wrapper.find('[data-calendar-next]').trigger('click')
    await flush()
    expect(store.anchorDay).toBe('2027-01-01')
    await wrapper.find('[data-calendar-prev]').trigger('click')
    await flush()
    expect(store.anchorDay).toBe('2026-12-01')

    await wrapper.find('[data-calendar-create]').trigger('click')
    expect(store.createOpen).toBe(true)
    expect(wrapper.find('[data-event-day]').exists()).toBe(true)
    await wrapper.find('.create-dialog__button').trigger('click')
    expect(store.createOpen).toBe(false)

    await wrapper.find('[data-calendar-back]').trigger('click')
    expect(page.currentPage).toBe('board')
    wrapper.unmount()
  })

  it('从白板回到日历（active 变 true）会重新拉取整屏数据', async () => {
    const { source } = await setup()
    const wrapper = mountCalendar()
    const before = source.calls.range
    await wrapper.setProps({ active: true })
    await flush()
    expect(source.calls.range).toBe(before + 1)
    wrapper.unmount()
  })

  it('点击定时日程块打开编辑表单（带 id 与 version）', async () => {
    const event = makeFixedEvent({
      id: 'e-edit',
      title: '可编辑日程',
      eventDay: TEST_DAY,
      allDay: false,
      startLocal: `${TEST_DAY}T09:00`,
      endLocal: `${TEST_DAY}T10:00`,
      version: 4,
    })
    const { store } = await setup({ events: [event] })
    const wrapper = mountCalendar()
    await wrapper.find('[data-event-block]').trigger('click')
    expect(store.editorOpen).toBe(true)
    expect(store.editingEvent?.id).toBe('e-edit')
    expect(wrapper.find('[data-event-dialog]').exists()).toBe(true)
    expect((wrapper.find('[data-event-title]').element as HTMLInputElement).value).toBe('可编辑日程')
    wrapper.unmount()
  })
})
