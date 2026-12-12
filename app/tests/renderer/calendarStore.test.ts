import { describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

import type { BlockOverlapDto } from '../../src/shared/api'
import { BoardDataError } from '../../src/renderer/data/errors'
import {
  BLOCK_STALE_MESSAGE,
  CALENDAR_STALE_MESSAGE,
  useCalendarStore,
} from '../../src/renderer/stores/calendar'
import {
  FakeBoardSource,
  FakeCalendarSource,
  makeBoardItemOnDay,
  makeDeadline,
  makeFixedEvent,
  makeItem,
  makePlanBlock,
  makeSchedulableItem,
} from './testDoubles'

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

  it('新建重复日程：走 createEventSeries，成功后关闭新建面板并重拉实例', async () => {
    const { store, source } = setup()
    store.openCreate()
    const callsBefore = source.calls.range
    const input = {
      title: '每周组会',
      allDay: false,
      startLocalTime: '09:00',
      endLocalTime: '10:00',
      rule: {
        startDay: ANCHOR,
        untilDay: null,
        frequency: 'weekly' as const,
        intervalN: 1,
        weekdays: [1],
      },
    }
    expect(await store.createEventSeries(input)).toBe(true)
    expect(source.calls.createEventSeries).toBe(1)
    expect(source.lastCreateEventSeriesInput).toEqual(input)
    expect(store.createOpen).toBe(false)
    expect(source.calls.range).toBe(callsBefore + 1)
  })

  it('重复日程创建失败：新建面板保留、错误就地显示', async () => {
    const { store, source } = setup()
    store.openCreate()
    source.createEventSeriesImpl = async () => {
      throw new BoardDataError({
        code: 'INVALID_INPUT',
        message: '结束时刻必须晚于开始时刻',
        retryable: false,
      })
    }
    const saved = await store.createEventSeries({
      title: 'x',
      allDay: false,
      startLocalTime: '10:00',
      endLocalTime: '09:00',
      rule: {
        startDay: ANCHOR,
        untilDay: null,
        frequency: 'daily',
        intervalN: 1,
        weekdays: [],
      },
    })
    expect(saved).toBe(false)
    expect(store.createOpen).toBe(true)
    expect(store.error).toBe('结束时刻必须晚于开始时刻')
  })

  it('跳过重复日程单次：series.skip(seriesId, originDay)，成功后关闭编辑并重拉', async () => {
    const { store, source } = setup()
    const occurrence = makeFixedEvent({
      id: 'instance-1',
      seriesId: 'series-1',
      originDay: '2026-12-07',
    })
    store.openEditor(occurrence)
    const callsBefore = source.calls.range
    expect(await store.skipEventOccurrence(occurrence)).toBe(true)
    expect(source.calls.skipEventOccurrence).toBe(1)
    expect(source.lastSkipEventOccurrenceInput).toEqual({
      seriesId: 'series-1',
      originDay: '2026-12-07',
    })
    expect(store.editorOpen).toBe(false)
    expect(source.calls.range).toBe(callsBefore + 1)

    const normal = makeFixedEvent({ id: 'single-1', seriesId: null })
    expect(await store.skipEventOccurrence(normal)).toBe(false)
    expect(store.error).toBe('这不是重复日程，无法跳过单次')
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

describe('calendar store：弹性时间块（波 2）', () => {
  function overlapDto(): BlockOverlapDto {
    return {
      kind: 'event',
      id: 'event-1',
      title: '课程',
      itemId: null,
      startLocal: `${ANCHOR}T14:00`,
      endLocal: `${ANCHOR}T15:00`,
      overlapStartLocal: `${ANCHOR}T14:00`,
      overlapEndLocal: `${ANCHOR}T15:00`,
    }
  }

  function blockSetup(): {
    store: ReturnType<typeof useCalendarStore>
    source: FakeCalendarSource
    boardSource: FakeBoardSource
  } {
    const { store, source } = setup()
    const boardSource = new FakeBoardSource()
    // 今天的板上没有候选任务；候选必须来自 calendar.candidates()（全库）。
    boardSource.board = {
      day: ANCHOR,
      cards: [],
      itemsById: {
        'task-1': makeBoardItemOnDay(
          makeItem({ id: 'task-1', kind: 'task', title: '复习' }),
          ANCHOR,
          'done',
        ),
      },
    }
    store.setBoardSource(boardSource)
    source.candidatesResult = [
      makeSchedulableItem({
        id: 'task-1',
        kind: 'task',
        title: '复习',
        parentTitle: null,
      }),
      makeSchedulableItem({
        id: 'yesterday-task',
        kind: 'task',
        title: '昨天板上的任务',
        parentTitle: null,
      }),
      makeSchedulableItem({
        id: 'child-1',
        kind: 'child',
        title: '子任务',
        parentTitle: '本名',
      }),
      makeSchedulableItem({
        id: 'repeat-1',
        kind: 'repeat',
        title: '每日背单词',
        parentTitle: null,
      }),
    ]
    return { store, source, boardSource }
  }

  it('候选来自 calendar.candidates()（含昨天板上的任务）；不再读 board/tray/books', async () => {
    const { store, source, boardSource } = blockSetup()
    store.beginBlockCreation(`${ANCHOR}T14:00`, `${ANCHOR}T15:30`)
    await flush()
    expect(store.blockPickerOpen).toBe(true)
    expect(store.draftBlock).toEqual({
      startLocal: `${ANCHOR}T14:00`,
      endLocal: `${ANCHOR}T15:30`,
    })
    expect(source.calls.candidates).toBe(1)
    expect(store.blockCandidates.map((item) => item.id).sort()).toEqual([
      'child-1',
      'repeat-1',
      'task-1',
      'yesterday-task',
    ])
    const kinds = store.blockCandidates.map((item) => item.kind).sort()
    expect(kinds).toEqual(['child', 'repeat', 'task', 'task'])
    // 关键回归：候选不再来自今天 board / tray / 本内子任务。
    expect(boardSource.calls.getBoard).toBe(0)
    expect(boardSource.calls.listTray).toBe(0)
    expect(boardSource.calls.bookDetail).toBe(0)
    expect(boardSource.calls.bookListTray).toBe(0)
  })

  it('新建块：无 id 调 saveBlock；overlaps 非空仍保存成功并保留提示', async () => {
    const { store, source } = blockSetup()
    source.overlapsOnSave = [overlapDto()]
    store.beginBlockCreation(`${ANCHOR}T14:00`, `${ANCHOR}T15:30`)
    await flush()
    const rangeCallsBefore = source.calls.range
    const saved = await store.createBlock('task-1', `${ANCHOR}T14:00`, `${ANCHOR}T15:30`)
    expect(saved).toBe(true)
    expect(source.calls.saveBlock).toBe(1)
    expect(source.lastSaveBlockInput).toEqual({
      itemId: 'task-1',
      startLocal: `${ANCHOR}T14:00`,
      endLocal: `${ANCHOR}T15:30`,
    })
    expect(source.lastSaveBlockInput?.id).toBeUndefined()
    expect(store.blockPickerOpen).toBe(false)
    expect(store.overlapNotice).toHaveLength(1)
    expect(source.calls.range).toBeGreaterThan(rangeCallsBefore)
    expect(store.error).toBeNull()
  })

  it('改块：带 id + expectedVersion；STALE 提示并重拉，不静默回滚', async () => {
    const { store, source } = setup()
    const block = makePlanBlock({
      id: 'block-1',
      version: 4,
      itemId: 'task-1',
      startLocal: `${ANCHOR}T14:00`,
      endLocal: `${ANCHOR}T15:30`,
    })
    store.openBlockPanel(block)
    const callsBefore = source.calls.range
    source.saveBlockImpl = async () => {
      throw staleError()
    }
    const saved = await store.moveBlock(block, `${ANCHOR}T16:00`, `${ANCHOR}T17:30`)
    expect(saved).toBe(false)
    expect(source.lastSaveBlockInput).toMatchObject({
      id: 'block-1',
      itemId: 'task-1',
      expectedVersion: 4,
    })
    expect(store.error).toBe(BLOCK_STALE_MESSAGE)
    expect(store.blockPanelOpen).toBe(true)
    expect(source.calls.range).toBeGreaterThan(callsBefore)
  })

  it('删除块：带 id + version，成功后关闭面板并重拉', async () => {
    const { store, source } = setup()
    const block = makePlanBlock({ id: 'block-9', version: 2, itemId: 'task-1' })
    store.openBlockPanel(block)
    const callsBefore = source.calls.range
    expect(await store.deleteBlock(block)).toBe(true)
    expect(source.calls.deleteBlock).toBe(1)
    expect(source.lastDeleteBlockInput).toEqual({ id: 'block-9', expectedVersion: 2 })
    expect(store.blockPanelOpen).toBe(false)
    expect(source.calls.range).toBe(callsBefore + 1)
  })

  it('块标题与完成态来自 board.get 同日状态；overlap 提示可收起', async () => {
    const { store, source } = blockSetup()
    source.rangeResult = {
      ...source.rangeResult,
      blocks: [
        makePlanBlock({
          id: 'block-1',
          itemId: 'task-1',
          startLocal: `${ANCHOR}T14:00`,
          endLocal: `${ANCHOR}T15:30`,
        }),
      ],
    }
    await store.load()
    expect(store.blockTitle('task-1')).toBe('复习')
    expect(store.blockDone(ANCHOR, 'task-1')).toBe(true)
    expect(store.blockDone('2026-12-13', 'task-1')).toBe(false)

    source.overlapsOnSave = [overlapDto()]
    store.beginBlockCreation(`${ANCHOR}T14:00`, `${ANCHOR}T15:30`)
    await flush()
    await store.createBlock('task-1', `${ANCHOR}T14:00`, `${ANCHOR}T15:30`)
    expect(store.overlapNotice).toHaveLength(1)
    store.dismissOverlap()
    expect(store.overlapNotice).toBeNull()
  })

  it('普通保存失败：就地错误、没有“假装已保存”', async () => {
    const { store, source } = setup()
    source.saveBlockImpl = async () => {
      throw new BoardDataError({ code: 'INVALID_INPUT', message: '结束时间必须晚于开始时间', retryable: false })
    }
    store.beginBlockCreation(`${ANCHOR}T14:00`, `${ANCHOR}T15:00`)
    await flush()
    expect(await store.createBlock('task-1', `${ANCHOR}T15:00`, `${ANCHOR}T14:00`)).toBe(false)
    expect(store.error).toBe('结束时间必须晚于开始时间')
    expect(store.overlapNotice).toBeNull()
  })
})
