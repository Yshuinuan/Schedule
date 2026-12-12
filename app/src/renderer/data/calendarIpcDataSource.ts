/** 日历数据源的 IPC 实现：解包 `window.api.calendar.*` 的 Result。 */
import type {
  AppApi,
  CalendarRangeDto,
  Day,
  FixedEventDto,
  SaveBlockInput,
  SaveBlockResult,
  SaveEventInput,
} from '../../shared/api'
import { unwrapResult } from './ipcDataSource'
import type { CalendarDataSource } from './CalendarDataSource'

export function createIpcCalendarDataSource(api: AppApi): CalendarDataSource {
  return {
    async range(input: { startDay: Day; endDay: Day }): Promise<CalendarRangeDto> {
      return unwrapResult(await api.calendar.range(input))
    },
    async saveEvent(input: SaveEventInput): Promise<FixedEventDto> {
      return unwrapResult(await api.calendar.saveEvent(input))
    },
    async deleteEvent(input: { id: string; expectedVersion: number }): Promise<void> {
      return unwrapResult(await api.calendar.deleteEvent(input))
    },
    async saveBlock(input: SaveBlockInput): Promise<SaveBlockResult> {
      return unwrapResult(await api.block.save(input))
    },
    async deleteBlock(input: { id: string; expectedVersion: number }): Promise<void> {
      return unwrapResult(await api.block.delete(input))
    },
  }
}
