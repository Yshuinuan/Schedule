/**
 * 日历数据源的内存实现（浏览器预览/无 IPC 时兜底；真实运行走 calendarIpcDataSource）。
 * 只保存单次日程；截止提醒来自 board 数据层，这里不伪造。
 */
import type { CalendarRangeDto, Day, FixedEventDto, SaveEventInput } from '../../shared/api'
import { isValidDay } from '../../shared/date'
import type { CalendarDataSource } from './CalendarDataSource'

interface MemoryEventRecord {
  event: FixedEventDto
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

export function createMemoryCalendarDataSource(): CalendarDataSource {
  let seq = 0
  const events: MemoryEventRecord[] = []

  function nextId(): string {
    seq += 1
    return `event-${seq}`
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
      return clone({
        startDay: input.startDay,
        endDay: input.endDay,
        events: matched,
        deadlines: [],
        // 值 = 空数组；为什么暂不完整：内存数据源尚未实现弹性块的保存与区间查询；
        // 谁替换：P2k 实现内存块后改为真实返回并删除本占位（p0o 兼容补丁）。
        blocks: [],
      })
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
  }
}
