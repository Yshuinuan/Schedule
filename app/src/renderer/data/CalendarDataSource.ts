/** 日历页数据源接口（D-005：页面/store 只依赖接口，不出现 IPC / window.api）。 */
import type {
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

export interface CalendarDataSource {
  /** 区间查询：`startDay`/`endDay` **两端都含**（调用方传闭区间，不得再减一天）。 */
  range(input: { startDay: Day; endDay: Day }): Promise<CalendarRangeDto>
  /** 全库未归档可排期候选（task/child/repeat，不受“今天板”限制）。 */
  candidates(): Promise<SchedulableItemDto[]>
  /** 新建（无 id）或修改（id + expectedVersion）。 */
  recognizeCourses?(input: import('../../shared/courses').CourseRequest): Promise<import('../../shared/courses').CoursePreview>
  importCourses?(input: import('../../shared/courses').CourseImport): Promise<import('../../shared/courses').CourseResult>
  saveEvent(input: SaveEventInput): Promise<FixedEventDto>
  /** 删除单次日程（版本不符 → STALE_VERSION）。 */
  deleteEvent(input: { id: string; expectedVersion: number }): Promise<void>
  /** 新建重复日程（时刻制，同日，不支持跨午夜）。 */
  createEventSeries(input: CreateEventSeriesInput): Promise<SeriesDto>
  /** 跳过重复日程的某一次（series.skip，沿用既有命令）。 */
  skipEventOccurrence(input: { seriesId: string; originDay: Day }): Promise<void>
  /** 保存弹性块（新建/修改）：冲突不阻止保存，`overlaps` 只用于提示。 */
  saveBlock(input: SaveBlockInput): Promise<SaveBlockResult>
  /** 删除弹性块（只删块，不动任务）。 */
  deleteBlock(input: { id: string; expectedVersion: number }): Promise<void>
  /** 某固定日程的联建便签（删除前核对数量/编辑表单列表）。 */
  linkCandidates(input: { query: string }): Promise<ItemDto[]>
  linkNote(input: { eventId: string; itemId: string }): Promise<void>
  linkedNotes(input: { eventId: string }): Promise<LinkedNotesDto>
  /** 新建联建便签（收入便签框，不上板）并关联到日程。 */
  createLinkedNote(input: CreateLinkedNoteInput): Promise<ItemDto>
  /** 解除联建（只解除关联，便签仍在便签框）。 */
  unlinkNote(input: { eventId: string; itemId: string }): Promise<void>
}
