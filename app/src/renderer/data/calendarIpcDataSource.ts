/** 日历数据源的 IPC 实现：解包 `window.api.calendar.*` 的 Result。 */
import type {
  AppApi,
  CalendarRangeDto,
  CreateEventSeriesInput,
  CreateLinkedNoteInput,
  Day,
  FixedEventDto,
  ItemDto,
  LinkedNotesDto,
  SaveBlockInput,
  SaveBlockResult,
  SaveEventInput,
  SchedulableItemDto,
  SeriesDto,
} from '../../shared/api'
import { unwrapResult } from './ipcDataSource'
import type { CalendarDataSource } from './CalendarDataSource'

export function createIpcCalendarDataSource(api: AppApi): CalendarDataSource {
  return {
    async range(input: { startDay: Day; endDay: Day }): Promise<CalendarRangeDto> {
      return unwrapResult(await api.calendar.range(input))
    },
    async candidates(): Promise<SchedulableItemDto[]> {
      return unwrapResult(await api.calendar.candidates())
    },
    async recognizeCourses(input) {
      return unwrapResult(await api.calendar.recognizeCourses(input))
    },
    async importCourses(input) {
      return unwrapResult(await api.calendar.importCourses(input))
    },
    async saveEvent(input: SaveEventInput): Promise<FixedEventDto> {
      return unwrapResult(await api.calendar.saveEvent(input))
    },
    async deleteEvent(input: { id: string; expectedVersion: number }): Promise<void> {
      return unwrapResult(await api.calendar.deleteEvent(input))
    },
    async createEventSeries(input: CreateEventSeriesInput): Promise<SeriesDto> {
      return unwrapResult(await api.series.createEvent(input))
    },
    async skipEventOccurrence(input: { seriesId: string; originDay: Day }): Promise<void> {
      return unwrapResult(await api.series.skip(input))
    },
    async saveBlock(input: SaveBlockInput): Promise<SaveBlockResult> {
      return unwrapResult(await api.block.save(input))
    },
    async deleteBlock(input: { id: string; expectedVersion: number }): Promise<void> {
      return unwrapResult(await api.block.delete(input))
    },
    async linkCandidates(input) { return unwrapResult(await api.event.linkCandidates(input)) },
    async linkNote(input) { return unwrapResult(await api.event.linkNote(input)) },
    async linkedNotes(input: { eventId: string }): Promise<LinkedNotesDto> {
      return unwrapResult(await api.event.linkedNotes(input))
    },
    async createLinkedNote(input: CreateLinkedNoteInput): Promise<ItemDto> {
      return unwrapResult(await api.event.createLinkedNote(input))
    },
    async unlinkNote(input: { eventId: string; itemId: string }): Promise<void> {
      return unwrapResult(await api.event.unlinkNote(input))
    },
  }
}
