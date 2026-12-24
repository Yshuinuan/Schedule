import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

import CalendarView from '../../src/renderer/views/CalendarView.vue'
import { useBoardStore } from '../../src/renderer/stores/board'
import { useCalendarStore } from '../../src/renderer/stores/calendar'
import { usePageStore } from '../../src/renderer/stores/page'
import {
  FakeBoardSource,
  FakeCalendarSource,
  TEST_DAY,
  makeBoardItemOnDay,
  makeDeadline,
  makeFixedEvent,
  makeItem,
  makePlanBlock,
  makeSchedulableItem,
} from './testDoubles'

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

async function setup(options: {
  view?: 'week' | 'month'
  events?: ReturnType<typeof makeFixedEvent>[]
  deadlines?: ReturnType<typeof makeDeadline>[]
  blocks?: ReturnType<typeof makePlanBlock>[]
  boardSource?: FakeBoardSource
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
  if (options.boardSource !== undefined) store.setBoardSource(options.boardSource)
  store.anchorDay = TEST_DAY
  store.today = TEST_DAY
  source.rangeResult = {
    startDay: TEST_DAY,
    endDay: TEST_DAY,
    events: options.events ?? [],
    deadlines: options.deadlines ?? [],
    blocks: options.blocks ?? [],
  }
  source.candidatesResult = [
    makeSchedulableItem({ id: 'task-1', kind: 'task', title: '复习', parentTitle: null }),
  ]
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

/** jsdom 没有布局：给周视图列一个 864px 高的假矩形，供指针换算。 */
function stubColumnRect(element: Element): void {
  element.getBoundingClientRect = () =>
    ({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 100,
      bottom: 864,
      width: 100,
      height: 864,
      toJSON: () => ({}),
    }) as DOMRect
}

function pointerEvent(type: string, clientY: number, pointerId = 1): MouseEvent {
  const event = new MouseEvent(type, { bubbles: true, clientY, button: 0 })
  Object.defineProperty(event, 'pointerId', { value: pointerId })
  return event
}

function makeTaskBoardSource(status: 'pending' | 'done' = 'done'): FakeBoardSource {
  const boardSource = new FakeBoardSource()
  boardSource.board = {
    day: TEST_DAY,
    cards: [],
    itemsById: {
      'task-1': makeBoardItemOnDay(
        makeItem({ id: 'task-1', kind: 'task', title: '复习' }),
        TEST_DAY,
        status,
      ),
    },
  }
  return boardSource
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

  it('23:59 的截止点在可视范围内，显示单一时刻', async () => {
    const point = makeFixedEvent({
      id: 'deadline-point', eventDay: TEST_DAY, title: '提交报告', isPoint: true,
      allDay: false, startLocal: TEST_DAY + 'T23:59', endLocal: '2026-12-11T00:00',
    })
    await setup({ events: [point] })
    const wrapper = mountCalendar()
    const block = wrapper.get('[data-event-block]')
    expect(block.classes()).toContain('is-point')
    const style = (block.element as HTMLElement).style
    expect(Number.parseFloat(style.top) / 100 * 540 + Number.parseFloat(style.height)).toBeLessThanOrEqual(540.01)
    expect(block.get('.cal-week__event-title').text()).toContain('23:59 提交报告')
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
    expect(top).toBeCloseTo((468 / 864) * 100, 1)
    expect(height).toBeCloseTo((75 / 864) * 100, 1)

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

  it.each([
    ['2026-12-07', '.cal-week__day-date'],
    [TEST_DAY, ''],
    ['2026-12-13', '.cal-week__day-weekday'],
  ] as const)('单击 %s 表头的日期、空白或星期打开对应白板，返回时保留日历锚点', async (day, part) => {
    const { store, page, board } = await setup()
    const source = new FakeBoardSource()
    await board.init(source)
    page.goCalendar()
    const wrapper = mountCalendar()
    const header = wrapper.get(`[data-week-day-header][data-day="${day}"]`)
    expect(header.attributes('title')).toContain('白板')
    await (part ? header.get(part) : header).trigger('click')
    await flush()
    expect(page.currentPage).toBe('board')
    expect(board.currentDay).toBe(day)
    expect(source.lastBoardDay).toBe(day)
    page.goCalendar()
    expect(store.anchorDay).toBe(day)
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
  it('周/月切换、上一期、下一期、新建，跨页导航独立', async () => {
    const { store, source } = await setup()
    const wrapper = mountCalendar()
    const rangeCallsBefore = source.calls.range
    expect(wrapper.find('[data-calendar-dock] [data-calendar-prev]').exists()).toBe(false)
    expect(wrapper.get('header [data-calendar-next]').attributes('aria-label')).toBe('下一周')

    await wrapper.find('[data-calendar-view-toggle]').trigger('click')
    await flush()
    expect(store.view).toBe('month')
    expect(source.calls.range).toBeGreaterThan(rangeCallsBefore)
    expect(store.anchorDay).toBe('2026-12-01')

    await wrapper.find('[data-calendar-next]').trigger('click')
    await flush()
    expect(store.anchorDay).toBe('2027-01-01')
    expect(wrapper.get('header [data-calendar-prev]').attributes('aria-label')).toBe('上个月')
    expect(wrapper.get('[data-month-day][data-day="2027-01-01"] [data-day-hint]').text()).toContain('元旦')
    await wrapper.find('[data-calendar-prev]').trigger('click')
    await flush()
    expect(store.anchorDay).toBe('2026-12-01')

    await wrapper.find('[data-calendar-create]').trigger('click')
    expect(store.createOpen).toBe(true)
    expect(wrapper.find('[data-event-day]').exists()).toBe(true)
    await wrapper.find('.create-dialog__button').trigger('click')
    expect(store.createOpen).toBe(false)

    expect(wrapper.find('[data-calendar-back]').exists()).toBe(false)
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
    expect(store.editorOpen).toBe(true)
    expect(wrapper.find('[data-event-dialog]').exists()).toBe(false)
    wrapper.unmount()
  })
})

describe('CalendarView：弹性块渲染与交互（波 2）', () => {
  it('块用虚线样式，显示任务标题/时段；done 加勾划线但仍在原位', async () => {
    const block = makePlanBlock({
      id: 'block-1',
      itemId: 'task-1',
      startLocal: `${TEST_DAY}T14:00`,
      endLocal: `${TEST_DAY}T15:30`,
    })
    await setup({ blocks: [block], boardSource: makeTaskBoardSource('done') })
    const wrapper = mountCalendar()
    const flex = wrapper.find('[data-block][data-block-id="block-1"]')
    expect(flex.exists()).toBe(true)
    expect(flex.classes()).toContain('cal-week__block')
    expect(flex.text()).toContain('复习')
    expect(flex.text()).toContain('14:00 – 15:30')
    expect(flex.classes()).toContain('is-done')
    expect(flex.find('[data-block-done]').exists()).toBe(true)
    // 完成不影响位置：仍在 14:00（54.17%）且高度 8.68%。
    expect(flex.attributes('style')).toContain('top: 54.1667%')
    wrapper.unmount()
  })

  it('跨日块同一 id 两天各渲染一段，段内时间按当天裁剪', async () => {
    const cross = makePlanBlock({
      id: 'block-cross',
      itemId: 'task-1',
      startLocal: `${TEST_DAY}T22:00`,
      endLocal: '2026-12-11T01:00',
    })
    await setup({ blocks: [cross], boardSource: makeTaskBoardSource('pending') })
    const wrapper = mountCalendar()
    const segments = wrapper.findAll('[data-block][data-block-id="block-cross"]')
    expect(segments).toHaveLength(2)
    const day12 = wrapper.find(`[data-week-day][data-day="${TEST_DAY}"] [data-block]`)
    const day13 = wrapper.find('[data-week-day][data-day="2026-12-11"] [data-block]')
    expect(day12.text()).toContain('22:00 – 24:00')
    expect(day13.text()).toContain('00:00 – 01:00')
    expect(day12.classes()).not.toContain('is-done')
    wrapper.unmount()
  })

  it('跨过凌晨 4 点的压缩边界仍按实际时刻选取', async () => {
    const { store } = await setup({ boardSource: makeTaskBoardSource('pending') })
    const wrapper = mountCalendar()
    const column = wrapper.get(`[data-week-day][data-day="${TEST_DAY}"]`)
    stubColumnRect(column.element)
    // 864px 视口中 00–04 每小时 18px，04–08 每小时 24px。
    column.element.dispatchEvent(pointerEvent('pointerdown', 54))
    column.element.dispatchEvent(pointerEvent('pointermove', 96))
    column.element.dispatchEvent(pointerEvent('pointerup', 96))
    await flush()
    expect(store.draftBlock?.startLocal).toBe(`${TEST_DAY}T03:00`)
    expect(store.draftBlock?.endLocal).toBe(`${TEST_DAY}T05:00`)
    wrapper.unmount()
  })

  it('空白拖选 → 实时选区 → 15 分钟吸附 → 打开任务选择框', async () => {
    const { store } = await setup({ boardSource: makeTaskBoardSource('pending') })
    const wrapper = mountCalendar()
    const column = wrapper.find(`[data-week-day][data-day="${TEST_DAY}"]`)
    stubColumnRect(column.element)
    // 夜间压缩后 14:00 对应 468px，每小时 50px。
    column.element.dispatchEvent(pointerEvent('pointerdown', 474))
    column.element.dispatchEvent(pointerEvent('pointermove', 537))
    await flush()
    expect(wrapper.find('[data-block-selection]').exists()).toBe(true)
    column.element.dispatchEvent(pointerEvent('pointerup', 537))
    await flush()
    expect(store.blockPickerOpen).toBe(true)
    expect(store.draftBlock?.startLocal).toBe(`${TEST_DAY}T14:00`)
    expect(store.draftBlock?.endLocal).toBe(`${TEST_DAY}T15:30`)
    expect(wrapper.find('[data-block-picker]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('整体拖动块：起点吸附 15 分钟、终点按原时长平移，松手一次提交', async () => {
    const block = makePlanBlock({
      id: 'block-1',
      itemId: 'task-1',
      startLocal: `${TEST_DAY}T14:00`,
      endLocal: `${TEST_DAY}T15:30`,
      version: 3,
    })
    const { store, source } = await setup({
      blocks: [block],
      boardSource: makeTaskBoardSource('pending'),
    })
    const wrapper = mountCalendar()
    const column = wrapper.find(`[data-week-day][data-day="${TEST_DAY}"]`)
    stubColumnRect(column.element)
    const flex = wrapper.find('[data-block][data-block-id="block-1"]')
    flex.element.dispatchEvent(pointerEvent('pointerdown', 468))
    window.dispatchEvent(pointerEvent('pointermove', 518)) // +50px = +60min → 15:00
    window.dispatchEvent(pointerEvent('pointerup', 518))
    await flush()
    await flush()
    expect(source.calls.saveBlock).toBe(1)
    expect(source.lastSaveBlockInput).toMatchObject({
      id: 'block-1',
      itemId: 'task-1',
      startLocal: `${TEST_DAY}T15:00`,
      endLocal: `${TEST_DAY}T16:30`,
      expectedVersion: 3,
    })
    expect(store.blockPanelOpen).toBe(false)
    wrapper.unmount()
  })

  it('拖下缘：只变结束时间；吸附到 15 分钟', async () => {
    const block = makePlanBlock({
      id: 'block-1',
      itemId: 'task-1',
      startLocal: `${TEST_DAY}T14:00`,
      endLocal: `${TEST_DAY}T15:30`,
    })
    const { source } = await setup({
      blocks: [block],
      boardSource: makeTaskBoardSource('pending'),
    })
    const wrapper = mountCalendar()
    const column = wrapper.find(`[data-week-day][data-day="${TEST_DAY}"]`)
    stubColumnRect(column.element)
    const handle = wrapper.find('[data-block-resize="end"]')
    handle.element.dispatchEvent(pointerEvent('pointerdown', 543))
    window.dispatchEvent(pointerEvent('pointermove', 568)) // +25px = +30min → 16:00
    window.dispatchEvent(pointerEvent('pointerup', 568))
    await flush()
    await flush()
    expect(source.lastSaveBlockInput).toMatchObject({
      id: 'block-1',
      startLocal: `${TEST_DAY}T14:00`,
      endLocal: `${TEST_DAY}T16:00`,
    })
    wrapper.unmount()
  })

  it('冲突提示：overlaps 非空仍显示已保存；斜纹标识 + 知道了收起', async () => {
    const { store, source } = await setup({ boardSource: makeTaskBoardSource('pending') })
    source.overlapsOnSave = [
      {
        kind: 'event',
        id: 'event-1',
        title: '课程',
        itemId: null,
        startLocal: `${TEST_DAY}T14:00`,
        endLocal: `${TEST_DAY}T15:00`,
        overlapStartLocal: `${TEST_DAY}T14:00`,
        overlapEndLocal: `${TEST_DAY}T15:00`,
      },
    ]
    const wrapper = mountCalendar()
    store.beginBlockCreation(`${TEST_DAY}T14:00`, `${TEST_DAY}T15:30`)
    await flush()
    await wrapper.find('[data-block-candidate]').trigger('click')
    await wrapper.find('[data-block-confirm]').trigger('click')
    await flush()
    await flush()
    expect(source.lastSaveBlockInput).toMatchObject({
      itemId: 'task-1',
      startLocal: `${TEST_DAY}T14:00`,
      endLocal: `${TEST_DAY}T15:30`,
    })
    expect(source.lastSaveBlockInput?.id).toBeUndefined()
    expect(wrapper.find('[data-block-overlap-notice]').text()).toContain('已保存')
    expect(wrapper.find('[data-overlap-line]').text()).toBe('与「课程」重叠 14:00–15:00')
    expect(wrapper.findAll('[data-overlap-marker]')).toHaveLength(1)
    expect(wrapper.text()).not.toContain('取消保存')
    await wrapper.find('[data-overlap-dismiss]').trigger('click')
    expect(wrapper.find('[data-block-overlap-notice]').exists()).toBe(false)
    expect(wrapper.findAll('[data-overlap-marker]')).toHaveLength(0)
    wrapper.unmount()
  })

  it('点块打开小面板；删除二次确认后调用 block.delete', async () => {
    const block = makePlanBlock({
      id: 'block-1',
      itemId: 'task-1',
      startLocal: `${TEST_DAY}T14:00`,
      endLocal: `${TEST_DAY}T15:30`,
      version: 5,
    })
    const { source } = await setup({
      blocks: [block],
      boardSource: makeTaskBoardSource('pending'),
    })
    const wrapper = mountCalendar()
    await wrapper.find('[data-block]').trigger('click')
    expect(wrapper.find('[data-block-panel]').exists()).toBe(true)
    expect(wrapper.find('[data-block-panel-time]').text()).toBe('12-10 14:00 – 15:30')
    await wrapper.find('[data-block-delete]').trigger('click')
    await wrapper.find('[data-block-delete-cancel]').trigger('click')
    expect(source.calls.deleteBlock).toBe(0)
    await wrapper.find('[data-block-delete]').trigger('click')
    await wrapper.find('[data-block-delete-confirm-yes]').trigger('click')
    await flush()
    await flush()
    expect(source.calls.deleteBlock).toBe(1)
    expect(source.lastDeleteBlockInput).toEqual({ id: 'block-1', expectedVersion: 5 })
    wrapper.unmount()
  })
})

describe('CalendarView：空闲时间（R25）', () => {
  it('周视图标出未占用时段：日程 14:00–15:30 与块 16:00–17:00 之间保留空闲；全天日程不参与', async () => {
    const event = makeFixedEvent({
      id: 'e-timed',
      title: '课程',
      eventDay: TEST_DAY,
      allDay: false,
      startLocal: `${TEST_DAY}T14:00`,
      endLocal: `${TEST_DAY}T15:30`,
    })
    const allDay = makeFixedEvent({
      id: 'e-allday',
      title: '全天',
      eventDay: TEST_DAY,
      allDay: true,
    })
    const block = makePlanBlock({
      id: 'b1',
      itemId: 'task-1',
      startLocal: `${TEST_DAY}T16:00`,
      endLocal: `${TEST_DAY}T17:00`,
    })
    await setup({ events: [event, allDay], blocks: [block], boardSource: makeTaskBoardSource('pending') })
    const wrapper = mountCalendar()
    const segments = wrapper.findAll(`[data-free-segment][data-day="${TEST_DAY}"]`)
    expect(segments).toHaveLength(3)
    expect(
      segments.map((segment) => [
        Number(segment.attributes('data-start-minute')),
        Number(segment.attributes('data-end-minute')),
      ]),
    ).toEqual([
      [0, 840],
      [930, 960],
      [1020, 1440],
    ])
    wrapper.unmount()
  })

  it('全天日程/截止不改变空闲；月视图不显示空闲层', async () => {
    const allDay = makeFixedEvent({ id: 'e-all', eventDay: TEST_DAY, allDay: true })
    const deadline = makeDeadline({ dueDay: TEST_DAY })
    await setup({ events: [allDay], deadlines: [deadline] })
    const week = mountCalendar()
    expect(week.findAll(`[data-free-segment][data-day="${TEST_DAY}"]`)).toHaveLength(1)
    expect(week.find(`[data-free-segment][data-day="${TEST_DAY}"]`).attributes('data-end-minute')).toBe(
      '1440',
    )
    week.unmount()

    await setup({ view: 'month', events: [allDay] })
    const month = mountCalendar()
    expect(month.find('[data-calendar-month]').exists()).toBe(true)
    expect(month.findAll('[data-free-segment]')).toHaveLength(0)
    month.unmount()
  })
})

describe('CalendarView：截止点击与月历事项', () => {
  it('周历点截止：打开对应任务详情并切到白板页', async () => {
    const ctx = await setup({
      deadlines: [
        makeDeadline({ itemId: 'task-deadline', dueDay: TEST_DAY, title: '交周报' }),
      ],
    })
    await ctx.board.init(new FakeBoardSource())
    const wrapper = mountCalendar()
    await flush()
    await wrapper.find('[data-deadline]').trigger('click')
    await flush()
    await flush()
    expect(ctx.page.currentPage).toBe('board')
    expect(ctx.board.detailOpen).toBe(true)
    expect(ctx.board.detailItemId).toBe('task-deadline')
    wrapper.unmount()
  })

  it('月历点事项：打开日程编辑', async () => {
    const ctx = await setup({
      view: 'month',
      events: [
        makeFixedEvent({
          id: 'event-month',
          eventDay: TEST_DAY,
          title: '月历日程',
          allDay: true,
          startLocal: null,
          endLocal: null,
        }),
      ],
    })
    const wrapper = mountCalendar()
    await flush()
    await wrapper.find('[data-month-item-kind="event"]').trigger('click')
    expect(ctx.store.editorOpen).toBe(true)
    expect(ctx.store.editingEvent?.id).toBe('event-month')
    wrapper.unmount()
  })

  it('月历点截止：打开对应任务详情并切到白板页', async () => {
    const ctx = await setup({
      view: 'month',
      deadlines: [
        makeDeadline({ itemId: 'month-deadline', dueDay: TEST_DAY, title: '月历截止' }),
      ],
    })
    await ctx.board.init(new FakeBoardSource())
    const wrapper = mountCalendar()
    await flush()
    await wrapper.find('[data-month-item-kind="deadline"]').trigger('click')
    await flush()
    await flush()
    expect(ctx.page.currentPage).toBe('board')
    expect(ctx.board.detailOpen).toBe(true)
    expect(ctx.board.detailItemId).toBe('month-deadline')
    wrapper.unmount()
  })

  it('日历页新建 Markdown 文档：document.create + placeDocument，留在日历页', async () => {
    const ctx = await setup()
    ctx.page.currentPage = 'calendar'
    const boardSource = new FakeBoardSource()
    await ctx.board.init(boardSource)
    const wrapper = mountCalendar()
    await flush()
    await wrapper.find('[data-calendar-create]').trigger('click')
    await wrapper.find('[data-note-type="document"]').trigger('click')
    await wrapper.find('[data-doc-title]').setValue('资料索引')
    await wrapper.find('[data-doc-body]').setValue('# 索引')
    await wrapper.find('.create-dialog__button--primary').trigger('click')
    await flush()
    await flush()
    expect(boardSource.calls.documentCreate).toBe(1)
    expect(boardSource.calls.placeDocument).toBe(1)
    expect(boardSource.lastPlaceDocumentInput?.day).toBe(TEST_DAY)
    expect(ctx.store.createOpen).toBe(false)
    expect(ctx.page.currentPage).toBe('calendar')
    expect(wrapper.find('[data-calendar-page]').exists()).toBe(true)
    wrapper.unmount()
  })
})
