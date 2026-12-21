/**
 * 日历数据源的内存实现（浏览器预览/无 IPC 时兜底；真实运行走 calendarIpcDataSource）。
 * 只保存单次日程；截止提醒来自 board 数据层，这里不伪造。
 */
import type {
  BlockOverlapDto,
  CalendarRangeDto,
  CreateEventSeriesInput,
  CreateLinkedNoteInput,
  Day,
  FixedEventDto,
  ItemDto,
  LinkedNotesDto,
  PlanBlockDto,
  SaveBlockInput,
  SaveBlockResult,
  SaveEventInput,
  SchedulableItemDto,
  SeriesDto,
} from '../../shared/api'
import { addDays, isValidDay } from '../../shared/date'
import { formatRepeatRule } from '../../shared/repeat'
import type { CalendarDataSource } from './CalendarDataSource'

interface MemoryEventRecord {
  event: FixedEventDto
}

interface MemoryBlockRecord {
  block: PlanBlockDto
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function intersect(startLocal: string, endLocal: string, otherStart: string, otherEnd: string): {
  startLocal: string
  endLocal: string
} | null {
  const start = startLocal > otherStart ? startLocal : otherStart
  const end = endLocal < otherEnd ? endLocal : otherEnd
  return start < end ? { startLocal: start, endLocal: end } : null
}

export function createMemoryCalendarDataSource(): CalendarDataSource {
  let seq = 0
  let blockSeq = 0
  let seriesSeq = 0
  const events: MemoryEventRecord[] = []
  const blocks: MemoryBlockRecord[] = []
  /** 日程 → 联建便签（浏览器兜底只存内存，不同步 board 框）。 */
  const linkedNotesByEvent = new Map<string, ItemDto[]>()
  let noteSeq = 0

  function nextId(): string {
    seq += 1
    return `event-${seq}`
  }

  function nextBlockId(): string {
    blockSeq += 1
    return `block-${blockSeq}`
  }

  /** 冲突计算（与 p1k 同口径）：正长度交集；全天日程不参与；端点相接不算。 */
  function overlapsFor(
    blockId: string,
    startLocal: string,
    endLocal: string,
  ): BlockOverlapDto[] {
    const overlapped: BlockOverlapDto[] = []
    for (const record of events) {
      const event = record.event
      if (event.isPoint || event.cancelled || event.allDay || event.startLocal === null || event.endLocal === null) {
        continue
      }
      const hit = intersect(startLocal, endLocal, event.startLocal, event.endLocal)
      if (hit === null) continue
      overlapped.push({
        kind: 'event',
        id: event.id,
        title: event.title,
        itemId: null,
        startLocal: event.startLocal,
        endLocal: event.endLocal,
        overlapStartLocal: hit.startLocal,
        overlapEndLocal: hit.endLocal,
      })
    }
    for (const record of blocks) {
      const other = record.block
      if (other.id === blockId) continue
      const hit = intersect(startLocal, endLocal, other.startLocal, other.endLocal)
      if (hit === null) continue
      overlapped.push({
        kind: 'block',
        id: other.id,
        title: other.itemId,
        itemId: other.itemId,
        startLocal: other.startLocal,
        endLocal: other.endLocal,
        overlapStartLocal: hit.startLocal,
        overlapEndLocal: hit.endLocal,
      })
    }
    return overlapped.sort((a, b) => {
      if (a.overlapStartLocal !== b.overlapStartLocal) {
        return a.overlapStartLocal < b.overlapStartLocal ? -1 : 1
      }
      if (a.kind !== b.kind) return a.kind < b.kind ? -1 : 1
      return a.id < b.id ? -1 : 1
    })
  }

  // 内存实现没有事项表；块冲突文案里以 itemId 作为可区分标题。
  function validateBlock(input: SaveBlockInput): void {
    if (typeof input.itemId !== 'string' || input.itemId.trim() === '') {
      throw new Error('必须选择任务')
    }
    if (input.endLocal <= input.startLocal) throw new Error('结束时间必须晚于开始时间')
  }

  function validateEventSeries(input: CreateEventSeriesInput): void {
    const title = typeof input.title === 'string' ? input.title.trim() : ''
    if (title.length === 0) throw new Error('日程名称不能为空')
    if (title.length > 200) throw new Error('日程名称最多 200 字')
    if (input.allDay) {
      if ((input.startLocalTime ?? null) !== null || (input.endLocalTime ?? null) !== null) {
        throw new Error('全天重复日程不能设置起止时刻')
      }
      return
    }
    const pattern = /^(\d{2}):(\d{2})$/
    if (
      typeof input.startLocalTime !== 'string' ||
      typeof input.endLocalTime !== 'string' ||
      !pattern.test(input.startLocalTime) ||
      !pattern.test(input.endLocalTime)
    ) {
      throw new Error('非全天重复日程必须填写起止时刻')
    }
    if (input.endLocalTime <= input.startLocalTime) {
      throw new Error('结束时刻必须晚于开始时刻（暂不支持跨午夜）')
    }
  }

  function validate(input: SaveEventInput): void {
    const title = typeof input.title === 'string' ? input.title.trim() : ''
    if (title.length === 0) throw new Error('日程名称不能为空')
    if (title.length > 200) throw new Error('日程名称最多 200 字')
    if (!isValidDay(input.eventDay)) throw new Error('日期不合法')
    if (input.allDay) {
      if ((input.startLocal ?? null) !== null || (input.endLocal ?? null) !== null) {
        throw new Error('全天日程不能设置起止时间')
      }
      return
    }
    if (
      typeof input.startLocal !== 'string' ||
      typeof input.endLocal !== 'string' ||
      input.startLocal.length !== 16 ||
      input.endLocal.length !== 16
    ) {
      throw new Error('非全天日程必须填写起止时间')
    }
    if (input.endLocal <= input.startLocal) throw new Error('结束时间必须晚于开始时间')
  }

  return {
    async range(input: { startDay: Day; endDay: Day }): Promise<CalendarRangeDto> {
      if (!isValidDay(input.startDay) || !isValidDay(input.endDay)) throw new Error('日期不合法')
      if (input.endDay < input.startDay) throw new Error('区间结束日不能早于开始日')
      const matched = events
        .map((record) => record.event)
        .filter((event) => event.eventDay >= input.startDay && event.eventDay <= input.endDay)
      const rangeStartLocal = `${input.startDay}T00:00`
      const rangeEndLocal = `${addDays(input.endDay, 1)}T00:00`
      const matchedBlocks = blocks
        .map((record) => record.block)
        .filter(
          (block) =>
            block.startLocal < rangeEndLocal && block.endLocal > rangeStartLocal,
        )
        .sort((a, b) =>
          a.startLocal === b.startLocal ? (a.id < b.id ? -1 : 1) : a.startLocal < b.startLocal ? -1 : 1,
        )
      return clone({
        startDay: input.startDay,
        endDay: input.endDay,
        events: matched,
        deadlines: [],
        blocks: matchedBlocks,
      })
    },

    /** 浏览器兜底没有事项表，因此没有可排期候选；真实运行走 IPC。 */
    async candidates(): Promise<SchedulableItemDto[]> {
      return []
    },

    async saveEvent(input: SaveEventInput): Promise<FixedEventDto> {
      validate(input)
      const title = input.title.trim()
      if (input.id === undefined) {
        const event: FixedEventDto = {
          id: nextId(),
          seriesId: null,
          originDay: input.eventDay,
          title,
          description: input.description ?? '',
          eventDay: input.eventDay,
          allDay: input.allDay,
          isPoint: input.isPoint && !input.allDay ? true : undefined,
          startLocal: input.allDay ? null : (input.startLocal ?? null),
          endLocal: input.allDay ? null : (input.endLocal ?? null),
          cancelled: false,
          version: 1,
        }
        events.push({ event })
        return clone(event)
      }
      const record = events.find((candidate) => candidate.event.id === input.id)
      if (!record) throw new Error('日程不存在，可能已被删除')
      if (record.event.version !== input.expectedVersion) {
        throw new Error('日程已在别处更新，请刷新后重试')
      }
      record.event = {
        ...record.event,
        title,
        description: input.description ?? record.event.description,
        eventDay: input.eventDay,
        allDay: input.allDay,
          isPoint: input.isPoint && !input.allDay ? true : undefined,
        startLocal: input.allDay ? null : (input.startLocal ?? null),
        endLocal: input.allDay ? null : (input.endLocal ?? null),
        version: record.event.version + 1,
      }
      return clone(record.event)
    },

    async deleteEvent(input: { id: string; expectedVersion: number }): Promise<void> {
      const index = events.findIndex((candidate) => candidate.event.id === input.id)
      if (index === -1) throw new Error('日程不存在，可能已被删除')
      if (events[index]?.event.version !== input.expectedVersion) {
        throw new Error('日程已在别处更新，请刷新后重试')
      }
      events.splice(index, 1)
    },

    async createEventSeries(input: CreateEventSeriesInput): Promise<SeriesDto> {
      validateEventSeries(input)
      seriesSeq += 1
      return clone({
        id: `event-series-${seriesSeq}`,
        kind: 'event',
        rule: input.rule,
        ruleLabel: formatRepeatRule(input.rule),
        version: 1,
      })
    },

    async skipEventOccurrence(): Promise<void> {
      // 内存兜底没有物化实例；真实运行由 IPC 处理。
    },

    async saveBlock(input: SaveBlockInput): Promise<SaveBlockResult> {
      validateBlock(input)
      if (input.id === undefined) {
        const block: PlanBlockDto = {
          id: nextBlockId(),
          itemId: input.itemId,
          startLocal: input.startLocal,
          endLocal: input.endLocal,
          version: 1,
        }
        blocks.push({ block })
        return clone({ block, overlaps: overlapsFor(block.id, block.startLocal, block.endLocal) })
      }
      const record = blocks.find((candidate) => candidate.block.id === input.id)
      if (!record) throw new Error('时间块不存在，可能已被删除')
      if (record.block.version !== input.expectedVersion) {
        throw new Error('时间块已在别处更新，请刷新后重试')
      }
      record.block = {
        ...record.block,
        itemId: input.itemId,
        startLocal: input.startLocal,
        endLocal: input.endLocal,
        version: record.block.version + 1,
      }
      return clone({
        block: record.block,
        overlaps: overlapsFor(record.block.id, record.block.startLocal, record.block.endLocal),
      })
    },

    async deleteBlock(input: { id: string; expectedVersion: number }): Promise<void> {
      const index = blocks.findIndex((candidate) => candidate.block.id === input.id)
      if (index === -1) throw new Error('时间块不存在，可能已被删除')
      if (blocks[index]?.block.version !== input.expectedVersion) {
        throw new Error('时间块已在别处更新，请刷新后重试')
      }
      blocks.splice(index, 1)
    },

    async linkedNotes(input: { eventId: string }): Promise<LinkedNotesDto> {
      return {
        eventId: input.eventId,
        notes: clone(linkedNotesByEvent.get(input.eventId) ?? []),
      }
    },

    async createLinkedNote(input: CreateLinkedNoteInput): Promise<ItemDto> {
      noteSeq += 1
      const title = input.kind === 'task' ? (input.title ?? '').trim() : ''
      if (input.kind === 'task' && title === '') throw new Error('任务标题不能为空')
      const note: ItemDto = {
        id: `linked-note-${noteSeq}`,
        kind: input.kind,
        title: input.kind === 'task' ? title : '',
        bodyMd: input.bodyMd ?? '',
        dueDay: null,
        priority: 0,
        estimateMin: null,
        version: 1,
        archived: false,
        parentId: null,
        originDay: '',
        status: 'pending',
        trayOrder: 0,
        seriesId: null,
        returnedFromDay: null,
      }
      const list = linkedNotesByEvent.get(input.eventId) ?? []
      list.push(note)
      linkedNotesByEvent.set(input.eventId, list)
      return clone(note)
    },

    async unlinkNote(input: { eventId: string; itemId: string }): Promise<void> {
      const list = linkedNotesByEvent.get(input.eventId) ?? []
      linkedNotesByEvent.set(
        input.eventId,
        list.filter((note) => note.id !== input.itemId),
      )
    },
  }
}
