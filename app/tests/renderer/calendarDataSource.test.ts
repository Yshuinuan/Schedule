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

  it('candidates 调 calendar.candidates() 并解包；createEventSeries 调 series.createEvent', async () => {
    const { api, calls, state } = makeMockApi()
    const source = createIpcCalendarDataSource(api)
    const candidates = await source.candidates()
    expect(calls.calendarCandidates).toBe(1)
    expect(candidates[0]).toMatchObject({ kind: 'task' })

    const series = await source.createEventSeries({
      title: '每周组会',
      allDay: false,
      startLocalTime: '09:00',
      endLocalTime: '10:00',
      rule: {
        startDay: TEST_DAY,
        untilDay: null,
        frequency: 'weekly',
        intervalN: 1,
        weekdays: [1],
      },
    })
    expect(calls.seriesCreateEvent).toBe(1)
    expect(state.lastCreateEventInput).toMatchObject({
      title: '每周组会',
      startLocalTime: '09:00',
      endLocalTime: '10:00',
    })
    expect(series.kind).toBe('event')

    await source.skipEventOccurrence({ seriesId: 'series-1', originDay: TEST_DAY })
    expect(calls.seriesSkip).toBe(1)
    expect(state.lastSkipSeriesInput).toEqual({
      seriesId: 'series-1',
      originDay: TEST_DAY,
    })

    api.calendar.candidates = async () => fail('IO_FAILED', '数据库不可用')
    await expect(source.candidates()).rejects.toBeInstanceOf(BoardDataError)
  })
})

describe('calendarMemoryDataSource：弹性块（含冲突计算）', () => {
  it('保存块与已有定时日程重叠 → overlaps 非空但保存成功', async () => {
    const source = createMemoryCalendarDataSource()
    const event = await source.saveEvent({
      eventDay: '2026-12-10',
      title: '课程',
      allDay: false,
      startLocal: '2026-12-10T14:00',
      endLocal: '2026-12-10T15:00',
    })
    const saved = await source.saveBlock({
      itemId: 'task-1',
      startLocal: '2026-12-10T14:30',
      endLocal: '2026-12-10T15:30',
    })
    expect(saved.block.id).toBe('block-1')
    expect(saved.overlaps).toHaveLength(1)
    expect(saved.overlaps[0]).toMatchObject({
      kind: 'event',
      id: event.id,
      title: '课程',
      overlapStartLocal: '2026-12-10T14:30',
      overlapEndLocal: '2026-12-10T15:00',
    })
    const range = await source.range({ startDay: '2026-12-10', endDay: '2026-12-10' })
    expect(range.blocks).toHaveLength(1)
  })

  it('全天日程不参与冲突；端点相接不算重叠', async () => {
    const source = createMemoryCalendarDataSource()
    await source.saveEvent({
      eventDay: '2026-12-10',
      title: '全天',
      allDay: true,
      startLocal: null,
      endLocal: null,
    })
    await source.saveEvent({
      eventDay: '2026-12-10',
      title: '课程',
      allDay: false,
      startLocal: '2026-12-10T14:00',
      endLocal: '2026-12-10T15:00',
    })
    const adjacent = await source.saveBlock({
      itemId: 'task-1',
      startLocal: '2026-12-10T15:00',
      endLocal: '2026-12-10T16:00',
    })
    expect(adjacent.overlaps).toEqual([])
  })

  it('块与块重叠/同任务多段重叠照常保存；跨午夜两天都能查到', async () => {
    const source = createMemoryCalendarDataSource()
    await source.saveBlock({
      itemId: 'task-1',
      startLocal: '2026-12-10T22:00',
      endLocal: '2026-12-11T01:00',
    })
    const second = await source.saveBlock({
      itemId: 'task-1',
      startLocal: '2026-12-10T23:00',
      endLocal: '2026-12-11T00:30',
    })
    expect(second.overlaps).toHaveLength(1)
    expect(second.overlaps[0]).toMatchObject({ kind: 'block', itemId: 'task-1' })

    const day1 = await source.range({ startDay: '2026-12-10', endDay: '2026-12-10' })
    const day2 = await source.range({ startDay: '2026-12-11', endDay: '2026-12-11' })
    expect(day1.blocks.map((block) => block.id).sort()).toEqual(['block-1', 'block-2'])
    expect(day2.blocks.map((block) => block.id).sort()).toEqual(['block-1', 'block-2'])
  })

  it('改块带版本、删除块；版本过期报错', async () => {
    const source = createMemoryCalendarDataSource()
    const created = await source.saveBlock({
      itemId: 'task-1',
      startLocal: '2026-12-10T08:30',
      endLocal: '2026-12-10T10:05',
    })
    const moved = await source.saveBlock({
      id: created.block.id,
      expectedVersion: 1,
      itemId: 'task-1',
      startLocal: '2026-12-10T09:00',
      endLocal: '2026-12-10T10:35',
    })
    expect(moved.block.version).toBe(2)
    expect(moved.block.startLocal).toBe('2026-12-10T09:00')
    await expect(
      source.saveBlock({
        id: created.block.id,
        expectedVersion: 1,
        itemId: 'task-1',
        startLocal: '2026-12-10T09:00',
        endLocal: '2026-12-10T10:35',
      }),
    ).rejects.toThrow('别处更新')
    await source.deleteBlock({ id: created.block.id, expectedVersion: 2 })
    expect((await source.range({ startDay: '2026-12-10', endDay: '2026-12-10' })).blocks).toHaveLength(0)
  })
})

describe('calendarIpcDataSource：弹性块两条命令', () => {
  it('saveBlock 解包 block/overlaps 并透传入参', async () => {
    const { api, state, calls } = makeMockApi()
    const result = await createIpcCalendarDataSource(api).saveBlock({
      itemId: 'task-1',
      startLocal: '2026-12-10T14:00',
      endLocal: '2026-12-10T15:30',
    })
    expect(result.block.itemId).toBe('task-1')
    expect(state.lastBlockSaveInput).toMatchObject({
      itemId: 'task-1',
      startLocal: '2026-12-10T14:00',
      endLocal: '2026-12-10T15:30',
    })
    expect(calls.blockSave).toBe(1)
  })

  it('deleteBlock 透传 id/version；失败转 BoardDataError', async () => {
    const { api, state } = makeMockApi()
    const source = createIpcCalendarDataSource(api)
    await source.deleteBlock({ id: 'block-1', expectedVersion: 3 })
    expect(state.lastBlockDeleteInput).toEqual({ id: 'block-1', expectedVersion: 3 })

    api.block.save = async () => fail('STALE_VERSION', '时间块已在别处更新')
    await expect(
      source.saveBlock({
        id: 'block-1',
        expectedVersion: 1,
        itemId: 'task-1',
        startLocal: '2026-12-10T14:00',
        endLocal: '2026-12-10T15:30',
      }),
    ).rejects.toBeInstanceOf(BoardDataError)
  })
})

describe('calendarIpcDataSource：联建便签三条命令', () => {
  it('linkedNotes/createLinkedNote/unlinkNote 透传并解包', async () => {
    const { api, calls, state } = makeMockApi()
    const source = createIpcCalendarDataSource(api)
    const linked = await source.linkedNotes({ eventId: 'event-1' })
    expect(linked.eventId).toBe('event-1')
    expect(state.lastEventLinkedNotesInput).toEqual({ eventId: 'event-1' })

    const note = await source.createLinkedNote({
      eventId: 'event-1',
      kind: 'task',
      title: '整理资料',
      bodyMd: '',
    })
    expect(note.kind).toBe('task')
    expect(state.lastCreateLinkedNoteInput).toEqual({
      eventId: 'event-1',
      kind: 'task',
      title: '整理资料',
      bodyMd: '',
    })

    await source.unlinkNote({ eventId: 'event-1', itemId: note.id })
    expect(state.lastUnlinkNoteInput).toEqual({ eventId: 'event-1', itemId: note.id })
    expect(calls.eventCreateLinkedNote).toBe(1)
    expect(calls.eventUnlinkNote).toBe(1)
  })

  it('失败转 BoardDataError', async () => {
    const { api } = makeMockApi()
    api.event.createLinkedNote = async () => fail('INVALID_INPUT', '任务标题不能为空')
    const source = createIpcCalendarDataSource(api)
    await expect(
      source.createLinkedNote({ eventId: 'event-1', kind: 'task', title: '' }),
    ).rejects.toBeInstanceOf(BoardDataError)
  })
})

describe('calendarMemoryDataSource：联建便签兜底', () => {
  it('新建收入列表、解除后移除（便签本体数据源之外保留）', async () => {
    const source = createMemoryCalendarDataSource()
    await source.saveEvent({ eventDay: '2026-12-22', title: '讨论会', allDay: true })
    expect((await source.linkedNotes({ eventId: 'event-1' })).notes).toEqual([])
    const note = await source.createLinkedNote({
      eventId: 'event-1',
      kind: 'task',
      title: '整理资料',
    })
    expect(note.title).toBe('整理资料')
    expect((await source.linkedNotes({ eventId: 'event-1' })).notes).toHaveLength(1)
    await source.unlinkNote({ eventId: 'event-1', itemId: note.id })
    expect((await source.linkedNotes({ eventId: 'event-1' })).notes).toHaveLength(0)
    await expect(
      source.createLinkedNote({ eventId: 'event-1', kind: 'task', title: '  ' }),
    ).rejects.toThrow('任务标题不能为空')
  })
})

describe('calendarMemoryDataSource：重复日程与候选兜底', () => {
  it('候选：浏览器内存实现没有事项表 → 空数组', async () => {
    const source = createMemoryCalendarDataSource()
    await expect(source.candidates()).resolves.toEqual([])
  })

  it('createEventSeries 校验并返回 kind=event 的 SeriesDto（ruleLabel 走 formatRepeatRule）', async () => {
    const source = createMemoryCalendarDataSource()
    const series = await source.createEventSeries({
      title: '每周组会',
      allDay: false,
      startLocalTime: '09:00',
      endLocalTime: '10:00',
      rule: {
        startDay: '2026-12-07',
        untilDay: null,
        frequency: 'weekly',
        intervalN: 1,
        weekdays: [1],
      },
    })
    expect(series.kind).toBe('event')
    expect(series.ruleLabel).toBe('每周一')

    await expect(
      source.createEventSeries({
        title: '跨午夜',
        allDay: false,
        startLocalTime: '22:00',
        endLocalTime: '01:00',
        rule: {
          startDay: '2026-12-07',
          untilDay: null,
          frequency: 'daily',
          intervalN: 1,
          weekdays: [],
        },
      }),
    ).rejects.toThrow('跨午夜')
    await expect(
      source.createEventSeries({
        title: '   ',
        allDay: true,
        startLocalTime: null,
        endLocalTime: null,
        rule: {
          startDay: '2026-12-07',
          untilDay: null,
          frequency: 'daily',
          intervalN: 1,
          weekdays: [],
        },
      }),
    ).rejects.toThrow('名称不能为空')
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
